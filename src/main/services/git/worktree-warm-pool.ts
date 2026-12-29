import type { GitWorktreeMutationResult } from '@shared/types/git'
import * as Effect from 'effect/Effect'
import * as FileSystem from 'effect/FileSystem'
import { createLogger } from '../../logger'
import { platformPath, runPlatformEffect } from '../../platform/platform-services'
import { sha256 } from '../../adapters/platform/hashing'
import { runGit } from '../../adapters/git/run-git'
import { resolveCheckoutWorkerArgs } from '../../adapters/git/worktree'
import {
  asWorktreeMutation,
  runWorktreeGit,
  throwIfGitAborted,
} from '../../adapters/git/worktree-git'
import { lockSessionWorktree } from '../../adapters/git/worktree-session-lock'
import { managedWorktreeRoot } from './session-worktree-path'
import {
  removePoolDirectory,
  removePoolDirectoryUnlocked,
  resolveRootForPrewarm,
  sweepOrphanedWarmPool,
  waitForInFlightPrewarm,
} from './worktree-warm-pool-cleanup'

const logger = createLogger('worktree-warm-pool')
const MAX_WARM_ENTRIES_GLOBAL = 3
const WARM_ENTRY_IDLE_TTL_MS = 5 * 60_000
const PROJECT_HASH_LENGTH = 12
const CHECKOUT_COMPLETE_PERCENT = 100
const FALLBACK_RESULT = {
  ok: false,
  code: 'unknown',
  message: 'fallback',
} as const satisfies GitWorktreeMutationResult

interface WarmWorktreeEntry {
  readonly projectPath: string
  readonly poolPath: string
  readonly commit: string
  readonly createdAt: number
  timer?: ReturnType<typeof setTimeout>
}

interface ClaimWarmWorktreeInput {
  readonly projectPath: string
  readonly targetPath: string
  readonly branch: string
  readonly baseRef: string
  readonly signal?: AbortSignal
  readonly onBranch?: (created: boolean) => void
  readonly onCheckoutProgress?: (percentage: number) => void
}

const readyEntries = new Map<string, WarmWorktreeEntry>()
const prewarmInFlight = new Map<string, Promise<void>>()
let poolDisposed = false

function projectKey(projectPath: string) {
  return platformPath().resolve(projectPath)
}

function buildWarmPoolPath(projectPath: string, configuredRoot?: string | null) {
  const path = platformPath()
  const hash = sha256(projectKey(projectPath), 'hex').slice(0, PROJECT_HASH_LENGTH)
  const id = globalThis.crypto.randomUUID().slice(0, PROJECT_HASH_LENGTH)
  return path.join(managedWorktreeRoot(undefined, configuredRoot), '.warm-pool', hash, id)
}

function scheduleEviction(entry: WarmWorktreeEntry) {
  if (entry.timer) clearTimeout(entry.timer)
  entry.timer = setTimeout(() => {
    if (readyEntries.get(entry.projectPath)?.poolPath !== entry.poolPath) return
    readyEntries.delete(entry.projectPath)
    void removePoolDirectory(entry.projectPath, entry.poolPath)
  }, WARM_ENTRY_IDLE_TTL_MS)
  entry.timer.unref()
}

async function evictOldestIfFull() {
  while (readyEntries.size >= MAX_WARM_ENTRIES_GLOBAL) {
    let oldest: WarmWorktreeEntry | undefined
    for (const candidate of readyEntries.values()) {
      if (!oldest || candidate.createdAt < oldest.createdAt) oldest = candidate
    }
    if (!oldest) return
    readyEntries.delete(oldest.projectPath)
    if (oldest.timer) clearTimeout(oldest.timer)
    await removePoolDirectory(oldest.projectPath, oldest.poolPath)
  }
}

/**
 * Prepares at most one detached-HEAD warm worktree for `projectPath` under `.warm-pool` so the
 * next `New worktree` send can move and branch-switch it in milliseconds instead of checking out
 * every file from scratch. Runs asynchronously and swallows errors cleanly.
 */
export function scheduleWorktreePrewarm(input: {
  readonly projectPath: string
  readonly baseRef?: string
  readonly configuredRoot?: string | null
}) {
  if (poolDisposed) return
  const key = projectKey(input.projectPath)
  if (prewarmInFlight.has(key)) return
  const task = prewarmProjectWorktree(key, input.baseRef ?? 'HEAD', input.configuredRoot)
    .catch((error: unknown) => {
      logger.debug('Speculative worktree prewarm skipped', {
        projectPath: key,
        error: error instanceof Error ? error.message : String(error),
      })
    })
    .finally(() => {
      prewarmInFlight.delete(key)
    })
  prewarmInFlight.set(key, task)
}

async function prewarmProjectWorktree(
  projectPath: string,
  baseRef: string,
  configuredRoot?: string | null,
) {
  if (poolDisposed) return
  const resolved = await runGit(projectPath, ['rev-parse', '--verify', `${baseRef}^{commit}`])
  if (resolved.code !== 0 || poolDisposed) return
  const targetCommit = resolved.stdout.trim()
  if (!(await resolveRootForPrewarm(projectPath, targetCommit)) || poolDisposed) return
  const existing = readyEntries.get(projectPath)
  if (existing) {
    if (existing.commit === targetCommit) {
      scheduleEviction(existing)
      return
    }
    readyEntries.delete(projectPath)
    if (existing.timer) clearTimeout(existing.timer)
    await removePoolDirectory(projectPath, existing.poolPath)
  }

  await evictOldestIfFull()
  if (poolDisposed) return
  const poolPath = buildWarmPoolPath(projectPath, configuredRoot)
  const workerArgs = await resolveCheckoutWorkerArgs(projectPath)
  await runPlatformEffect(
    FileSystem.FileSystem.use((fs) =>
      fs.makeDirectory(platformPath().dirname(poolPath), { recursive: true }),
    ),
  )
  const added = await asWorktreeMutation([projectPath], async () => {
    if (poolDisposed) return FALLBACK_RESULT
    const res = await runGit(projectPath, [
      ...workerArgs,
      'worktree',
      'add',
      '--detach',
      poolPath,
      targetCommit,
    ])
    if (res.code !== 0) {
      await removePoolDirectoryUnlocked(projectPath, poolPath)
      return FALLBACK_RESULT
    }
    if (poolDisposed) {
      await removePoolDirectoryUnlocked(projectPath, poolPath)
      return FALLBACK_RESULT
    }
    return {
      ok: true,
      message: 'Pre-warmed worktree.',
      path: poolPath,
    } satisfies GitWorktreeMutationResult
  })
  if (!added.ok) return

  await evictOldestIfFull()
  const entry: WarmWorktreeEntry = {
    projectPath,
    poolPath,
    commit: targetCommit,
    createdAt: Date.now(),
  }
  scheduleEviction(entry)
  readyEntries.set(projectPath, entry)
}

async function resolveWarmClaimTargetCommit(key: string, input: ClaimWarmWorktreeInput) {
  throwIfGitAborted(input.signal)
  const [branchExists, targetExists, resolvedBase] = await Promise.all([
    runWorktreeGit(
      key,
      ['show-ref', '--verify', '--quiet', `refs/heads/${input.branch}`],
      input.signal,
    ),
    runPlatformEffect(
      FileSystem.FileSystem.use((fs) => fs.exists(input.targetPath)).pipe(
        Effect.catch(() => Effect.succeed(true)),
      ),
    ),
    runWorktreeGit(key, ['rev-parse', '--verify', `${input.baseRef}^{commit}`], input.signal),
  ])
  throwIfGitAborted(input.signal, branchExists)
  throwIfGitAborted(input.signal, resolvedBase)
  if (branchExists.code === 0 || targetExists || resolvedBase.code !== 0) return null
  return resolvedBase.stdout.trim()
}

async function checkoutMovedWarmEntry(
  key: string,
  entryCommit: string,
  targetCommit: string,
  input: ClaimWarmWorktreeInput,
) {
  input.onBranch?.(true)
  const checkoutArgs =
    targetCommit === entryCommit
      ? ['checkout', '-b', input.branch]
      : ['checkout', '--no-track', '-b', input.branch, input.baseRef]
  const checkedOut = await runWorktreeGit(input.targetPath, checkoutArgs, input.signal)
  if (checkedOut.aborted || input.signal?.aborted || checkedOut.code !== 0) {
    await removePoolDirectoryUnlocked(key, input.targetPath)
    await runGit(key, ['update-ref', '-d', `refs/heads/${input.branch}`])
    throwIfGitAborted(input.signal, checkedOut)
    return FALLBACK_RESULT
  }
  await lockSessionWorktree(key, input.targetPath)
  input.onCheckoutProgress?.(CHECKOUT_COMPLETE_PERCENT)
  return {
    ok: true,
    message: `Created worktree on ${input.branch}.`,
    path: input.targetPath,
  } satisfies GitWorktreeMutationResult
}

async function moveAndCheckoutWarmEntry(
  key: string,
  entry: WarmWorktreeEntry,
  input: ClaimWarmWorktreeInput,
  markHandled: () => void,
) {
  const targetCommit = await resolveWarmClaimTargetCommit(key, input)
  if (!targetCommit) {
    await removePoolDirectoryUnlocked(key, entry.poolPath)
    markHandled()
    return FALLBACK_RESULT
  }
  await runPlatformEffect(
    FileSystem.FileSystem.use((fs) =>
      fs.makeDirectory(platformPath().dirname(input.targetPath), { recursive: true }),
    ),
  )
  const moved = await runWorktreeGit(
    key,
    ['worktree', 'move', entry.poolPath, input.targetPath],
    input.signal,
  )
  const aborted = moved.aborted || input.signal?.aborted === true
  if (aborted || moved.code !== 0) {
    await removePoolDirectoryUnlocked(key, entry.poolPath)
    if (aborted) await removePoolDirectoryUnlocked(key, input.targetPath)
    markHandled()
    throwIfGitAborted(input.signal, moved)
    return FALLBACK_RESULT
  }
  markHandled()
  return checkoutMovedWarmEntry(key, entry.commit, targetCommit, input)
}

/**
 * Claims a pre-warmed detached worktree for `projectPath`, moves it atomically to `targetPath`,
 * creates and checks out `branch` at `baseRef`, and locks it for the Session. Returns `null` when
 * no warm entry is ready or if adoption cannot proceed, so the caller falls back to normal birth.
 */
export async function claimWarmWorktree(input: ClaimWarmWorktreeInput) {
  const key = projectKey(input.projectPath)
  await waitForInFlightPrewarm(prewarmInFlight.get(key), input.signal)
  const entry = readyEntries.get(key)
  if (!entry) return null
  readyEntries.delete(key)
  if (entry.timer) clearTimeout(entry.timer)

  let poolEntryHandled = false
  try {
    const claimed = await asWorktreeMutation([key], () =>
      moveAndCheckoutWarmEntry(key, entry, input, () => {
        poolEntryHandled = true
      }),
    )
    return claimed.ok ? claimed : null
  } finally {
    if (!poolEntryHandled) await removePoolDirectory(key, entry.poolPath)
  }
}

/** Enables the warm pool on Session Host startup and cleans up any `.warm-pool` orphans from prior crashes. */
export function activateWarmWorktreePool(configuredRoot?: string | null) {
  poolDisposed = false
  const active = new Set([...readyEntries.values()].map((entry) => entry.poolPath))
  void sweepOrphanedWarmPool(active, configuredRoot)
}

/** Disposes every active warm worktree entry (used on Session Host shutdown and in tests). */
export async function disposeWarmWorktreePool() {
  poolDisposed = true
  const pending = [...prewarmInFlight.values()]
  if (pending.length > 0) await Promise.allSettled(pending)
  const snapshot = [...readyEntries.values()]
  readyEntries.clear()
  await Promise.all(
    snapshot.map((entry) => {
      if (entry.timer) clearTimeout(entry.timer)
      return removePoolDirectory(entry.projectPath, entry.poolPath)
    }),
  )
}

/** Exposes current pool count for targeted unit tests. */
export function warmWorktreePoolSize() {
  return readyEntries.size
}
