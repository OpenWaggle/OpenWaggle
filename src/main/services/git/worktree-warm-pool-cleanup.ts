import type { GitWorktreeMutationResult } from '@shared/types/git'
import * as Effect from 'effect/Effect'
import * as FileSystem from 'effect/FileSystem'
import * as Option from 'effect/Option'
import { createLogger } from '../../logger'
import { platformPath, runPlatformEffect } from '../../platform/platform-services'
import { runGit } from '../../adapters/git/run-git'
import { hasSubmodulesOrCustomFilters } from '../../adapters/git/worktree-fast-checkout-plan'
import {
  asWorktreeMutation,
  runWorktreeGit,
  throwIfGitAborted,
} from '../../adapters/git/worktree-git'
import { lockSessionWorktree } from '../../adapters/git/worktree-session-lock'
import { managedWorktreeRoots } from './session-worktree-path'

const logger = createLogger('worktree-warm-pool')
const PID_PREFIX_RE = /^(\d+)-[0-9a-f]{8}-[0-9a-f]+$/iu
const LEGACY_ORPHAN_MAX_AGE_MS = 5 * 60_000
const CHECKOUT_COMPLETE_PERCENT = 100
export const WARM_POOL_FALLBACK_RESULT = {
  ok: false,
  code: 'unknown',
  message: 'fallback',
} as const satisfies GitWorktreeMutationResult

export interface ClaimWarmWorktreeInput {
  readonly projectPath: string
  readonly targetPath: string
  readonly branch: string
  readonly baseRef: string
  readonly signal?: AbortSignal
  readonly onBranch?: (created: boolean) => void
  readonly onCheckoutProgress?: (percentage: number) => void
}

function isProcessAlive(pid: number) {
  if (!Number.isInteger(pid) || pid <= 0) return false
  try {
    process.kill(pid, 0)
    return true
  } catch (error) {
    return error instanceof Error && 'code' in error && error.code === 'EPERM'
  }
}

/** Returns the repository top-level when eligible for warm staging (no submodules or custom filters). */
export async function resolveRootForPrewarm(projectPath: string, targetCommit: string) {
  const topRes = await runGit(projectPath, ['rev-parse', '--show-toplevel'])
  const topLevel = topRes.code === 0 ? topRes.stdout.trim() : ''
  if (!topLevel || (await hasSubmodulesOrCustomFilters(topLevel, targetCommit))) return null
  return topLevel
}

/** Awaits an in-flight prewarm task while honoring an optional abort signal. */
export async function waitForInFlightPrewarm(
  inflight: Promise<void> | undefined,
  signal?: AbortSignal,
) {
  if (!inflight) return
  if (!signal) {
    await inflight
    return
  }
  throwIfGitAborted(signal)
  let onAbort: (() => void) | undefined
  try {
    await Promise.race([
      inflight,
      new Promise<never>((_resolve, reject) => {
        onAbort = () =>
          reject(
            signal.reason instanceof Error
              ? signal.reason
              : new DOMException('Aborted', 'AbortError'),
          )
        signal.addEventListener('abort', onAbort, { once: true })
      }),
    ])
  } finally {
    if (onAbort) signal.removeEventListener('abort', onAbort)
  }
}

/** Removes a warm worktree entry; caller MUST already hold `asWorktreeMutation([projectPath])`. */
export async function removePoolDirectoryUnlocked(projectPath: string, poolPath: string) {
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

/** Removes a warm worktree entry serialized under the repository's Git mutation lock. */
export async function removePoolDirectory(projectPath: string, poolPath: string) {
  await asWorktreeMutation([projectPath], async () => {
    await removePoolDirectoryUnlocked(projectPath, poolPath)
    return {
      ok: true,
      message: 'Removed warm worktree.',
      path: poolPath,
    } satisfies GitWorktreeMutationResult
  }).catch(() => undefined)
}

async function pruneOrphanGitDir(gitDir: string) {
  await asWorktreeMutation([gitDir], async () => {
    await runGit(gitDir, ['worktree', 'prune'])
    return {
      ok: true,
      message: 'Pruned warm worktree.',
      path: gitDir,
    } satisfies GitWorktreeMutationResult
  }).catch(() => undefined)
}

function shouldKeepWarmCandidate(
  fs: FileSystem.FileSystem,
  candidate: string,
  entryName: string,
  isActivePath: (candidate: string) => boolean,
) {
  return Effect.gen(function* () {
    if (isActivePath(candidate)) return true
    const pidMatch = PID_PREFIX_RE.exec(entryName)
    if (pidMatch?.[1]) {
      const ownerPid = Number(pidMatch[1])
      if (ownerPid === process.pid || isProcessAlive(ownerPid)) return true
      return false
    }
    const stat = yield* fs.stat(candidate).pipe(Effect.catch(() => Effect.succeed(null)))
    if (!stat) return true
    const mtime = Option.getOrNull(stat.mtime)
    return mtime !== null && Date.now() - mtime.getTime() < LEGACY_ORPHAN_MAX_AGE_MS
  })
}

/** Validates claim prerequisites (branch free, target path free, base commit valid). */
export async function resolveWarmClaimTargetCommit(key: string, input: ClaimWarmWorktreeInput) {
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

/** Switches a moved warm worktree onto `branch` and locks it for the Session. */
export async function checkoutMovedWarmEntry(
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
    return WARM_POOL_FALLBACK_RESULT
  }
  await lockSessionWorktree(key, input.targetPath)
  input.onCheckoutProgress?.(CHECKOUT_COMPLETE_PERCENT)
  return {
    ok: true,
    message: `Created worktree on ${input.branch}.`,
    path: input.targetPath,
  } satisfies GitWorktreeMutationResult
}

/** Sweeps orphaned `.warm-pool` worktrees owned by dead processes across managed roots. */
export async function sweepOrphanedWarmPool(
  isActivePath: (candidate: string) => boolean,
  configuredRoot?: string | null,
) {
  const path = platformPath()
  const roots = managedWorktreeRoots(undefined, configuredRoot)
  await runPlatformEffect(
    FileSystem.FileSystem.use((fs) =>
      Effect.gen(function* () {
        for (const root of roots) {
          const warmRoot = path.join(root, '.warm-pool')
          if (!(yield* fs.exists(warmRoot))) continue
          for (const bucket of yield* fs.readDirectory(warmRoot)) {
            const dir = path.join(warmRoot, bucket)
            const entries = yield* fs
              .readDirectory(dir)
              .pipe(Effect.catch(() => Effect.succeed([])))
            for (const name of entries) {
              const candidate = path.join(dir, name)
              if (yield* shouldKeepWarmCandidate(fs, candidate, name, isActivePath)) continue
              const dotGit = yield* fs
                .readFileString(path.join(candidate, '.git'))
                .pipe(Effect.catch(() => Effect.succeed('')))
              const match = /^gitdir:\s*(.+)$/mu.exec(dotGit)
              yield* fs
                .remove(candidate, { recursive: true, force: true })
                .pipe(Effect.catch(() => Effect.void))
              if (match?.[1]) {
                const gitDir = path.resolve(candidate, match[1].trim(), '../..')
                yield* Effect.promise(() => pruneOrphanGitDir(gitDir))
              }
            }
          }
        }
      }),
    ).pipe(Effect.catch(() => Effect.void)),
  )
}
