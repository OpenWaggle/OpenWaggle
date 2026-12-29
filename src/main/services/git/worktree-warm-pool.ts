import type { GitWorktreeMutationResult } from '@shared/types/git'
import * as Effect from 'effect/Effect'
import * as FileSystem from 'effect/FileSystem'
import { createLogger } from '../../logger'
import { platformPath, runPlatformEffect } from '../../platform/platform-services'
import { sha256 } from '../../adapters/platform/hashing'
import { runGit } from '../../adapters/git/run-git'
import { worktreePathExists } from '../../adapters/git/worktree-add'
import {
  asWorktreeMutation,
  runWorktreeGit,
  throwIfGitAborted,
} from '../../adapters/git/worktree-git'
import { lockSessionWorktree } from '../../adapters/git/worktree-session-lock'
import { managedWorktreeRoot } from './session-worktree-path'

const logger = createLogger('worktree-warm-pool')
const MAX_WARM_ENTRIES_GLOBAL = 3
const WARM_ENTRY_IDLE_TTL_MS = 5 * 60_000
const PROJECT_HASH_LENGTH = 12
const CHECKOUT_COMPLETE_PERCENT = 100

interface WarmWorktreeEntry {
  readonly projectPath: string
  readonly poolPath: string
  readonly commit: string
  readonly createdAt: number
  timer: ReturnType<typeof setTimeout>
}

const readyEntries = new Map<string, WarmWorktreeEntry>()
const prewarmInFlight = new Map<string, Promise<void>>()

function projectKey(projectPath: string) {
  return platformPath().resolve(projectPath)
}

function buildWarmPoolPath(projectPath: string, configuredRoot?: string | null) {
  const path = platformPath()
  const key = projectKey(projectPath)
  const hash = sha256(key, 'hex').slice(0, PROJECT_HASH_LENGTH)
  const id = globalThis.crypto.randomUUID().slice(0, PROJECT_HASH_LENGTH)
  return path.join(managedWorktreeRoot(undefined, configuredRoot), '.warm-pool', hash, id)
}

async function removePoolDirectory(projectPath: string, poolPath: string) {
  try {
    await runGit(projectPath, ['worktree', 'unlock', poolPath])
    const removed = await runGit(projectPath, [
      'worktree',
      'remove',
      '--force',
      '--force',
      poolPath,
    ])
    if (removed.code !== 0) {
      await runPlatformEffect(
        FileSystem.FileSystem.use((fs) =>
          fs.remove(poolPath, { recursive: true, force: true }),
        ).pipe(Effect.catch(() => Effect.void)),
      )
      await runGit(projectPath, ['worktree', 'prune'])
    }
  } catch (error) {
    logger.debug('Could not remove warm worktree pool entry', {
      projectPath,
      poolPath,
      error: error instanceof Error ? error.message : String(error),
    })
  }
}

function scheduleEviction(entry: WarmWorktreeEntry) {
  clearTimeout(entry.timer)
  entry.timer = setTimeout(() => {
    const current = readyEntries.get(entry.projectPath)
    if (current?.poolPath !== entry.poolPath) return
    readyEntries.delete(entry.projectPath)
    void removePoolDirectory(entry.projectPath, entry.poolPath)
  }, WARM_ENTRY_IDLE_TTL_MS)
  entry.timer.unref()
}

async function evictOldestIfFull() {
  if (readyEntries.size < MAX_WARM_ENTRIES_GLOBAL) return
  let oldest: WarmWorktreeEntry | undefined
  for (const candidate of readyEntries.values()) {
    if (!oldest || candidate.createdAt < oldest.createdAt) oldest = candidate
  }
  if (!oldest) return
  readyEntries.delete(oldest.projectPath)
  clearTimeout(oldest.timer)
  await removePoolDirectory(oldest.projectPath, oldest.poolPath)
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
  if (await worktreePathExists(projectPath, '.gitmodules')) return
  const resolved = await runGit(projectPath, ['rev-parse', '--verify', `${baseRef}^{commit}`])
  if (resolved.code !== 0) return
  const targetCommit = resolved.stdout.trim()
  const existing = readyEntries.get(projectPath)
  if (existing) {
    if (existing.commit === targetCommit) {
      scheduleEviction(existing)
      return
    }
    readyEntries.delete(projectPath)
    clearTimeout(existing.timer)
    await removePoolDirectory(projectPath, existing.poolPath)
  }

  await evictOldestIfFull()
  const poolPath = buildWarmPoolPath(projectPath, configuredRoot)
  const parentDir = platformPath().dirname(poolPath)
  await runPlatformEffect(
    FileSystem.FileSystem.use((fs) => fs.makeDirectory(parentDir, { recursive: true })),
  )
  const added = await asWorktreeMutation([projectPath], async () => {
    const res = await runGit(projectPath, ['worktree', 'add', '--detach', poolPath, targetCommit])
    return res.code === 0
      ? ({
          ok: true,
          message: 'Pre-warmed worktree.',
          path: poolPath,
        } satisfies GitWorktreeMutationResult)
      : ({
          ok: false,
          code: 'unknown',
          message: res.stderr.trim() || 'Prewarm failed.',
        } satisfies GitWorktreeMutationResult)
  })
  if (!added.ok) return

  const entry: WarmWorktreeEntry = {
    projectPath,
    poolPath,
    commit: targetCommit,
    createdAt: Date.now(),
    timer: setTimeout(() => undefined, WARM_ENTRY_IDLE_TTL_MS),
  }
  scheduleEviction(entry)
  readyEntries.set(projectPath, entry)
}

/**
 * Claims a pre-warmed detached worktree for `projectPath`, moves it atomically to `targetPath`,
 * creates and checks out `branch` at `baseRef`, and locks it for the Session. Returns `null` when
 * no warm entry is ready or if adoption cannot proceed, so the caller falls back to normal birth.
 */
export async function claimWarmWorktree(input: {
  readonly projectPath: string
  readonly targetPath: string
  readonly branch: string
  readonly baseRef: string
  readonly signal?: AbortSignal
  readonly onBranch?: (created: boolean) => void
  readonly onCheckoutProgress?: (percentage: number) => void
}) {
  const key = projectKey(input.projectPath)
  const entry = readyEntries.get(key)
  if (!entry) return null
  readyEntries.delete(key)
  clearTimeout(entry.timer)

  const claimed = await asWorktreeMutation([key], async () => {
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
    if (branchExists.code === 0 || targetExists || resolvedBase.code !== 0) {
      await removePoolDirectory(key, entry.poolPath)
      return { ok: false, code: 'unknown', message: 'fallback' } satisfies GitWorktreeMutationResult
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
    if (moved.aborted || input.signal?.aborted) {
      await removePoolDirectory(key, entry.poolPath)
      await removePoolDirectory(key, input.targetPath)
      throwIfGitAborted(input.signal, moved)
    }
    if (moved.code !== 0) {
      await removePoolDirectory(key, entry.poolPath)
      return { ok: false, code: 'unknown', message: 'fallback' } satisfies GitWorktreeMutationResult
    }

    input.onBranch?.(true)
    const targetCommit = resolvedBase.stdout.trim()
    const checkoutArgs =
      targetCommit === entry.commit
        ? ['checkout', '-b', input.branch]
        : ['checkout', '--no-track', '-b', input.branch, input.baseRef]
    const checkedOut = await runWorktreeGit(input.targetPath, checkoutArgs, input.signal)
    if (checkedOut.aborted || input.signal?.aborted) {
      await removePoolDirectory(key, input.targetPath)
      await runGit(key, ['update-ref', '-d', `refs/heads/${input.branch}`])
      throwIfGitAborted(input.signal, checkedOut)
    }
    if (checkedOut.code !== 0) {
      await removePoolDirectory(key, input.targetPath)
      await runGit(key, ['update-ref', '-d', `refs/heads/${input.branch}`])
      return { ok: false, code: 'unknown', message: 'fallback' } satisfies GitWorktreeMutationResult
    }

    await lockSessionWorktree(key, input.targetPath)
    input.onCheckoutProgress?.(CHECKOUT_COMPLETE_PERCENT)
    return {
      ok: true,
      message: `Created worktree on ${input.branch}.`,
      path: input.targetPath,
    } satisfies GitWorktreeMutationResult
  })

  return claimed.ok ? claimed : null
}

/** Disposes every active warm worktree entry (used on Session Host shutdown and in tests). */
export async function disposeWarmWorktreePool() {
  const pending = [...prewarmInFlight.values()]
  if (pending.length > 0) await Promise.allSettled(pending)
  const snapshot = [...readyEntries.values()]
  readyEntries.clear()
  await Promise.all(
    snapshot.map((entry) => {
      clearTimeout(entry.timer)
      return removePoolDirectory(entry.projectPath, entry.poolPath)
    }),
  )
}

/** Exposes current pool count for targeted unit tests. */
export function warmWorktreePoolSize() {
  return readyEntries.size
}
