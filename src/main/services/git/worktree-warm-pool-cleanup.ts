import type { GitWorktreeMutationResult } from '@shared/types/git'
import * as Effect from 'effect/Effect'
import * as FileSystem from 'effect/FileSystem'
import { createLogger } from '../../logger'
import { platformPath, runPlatformEffect } from '../../platform/platform-services'
import { runGit } from '../../adapters/git/run-git'
import { hasSubmodulesOrCustomFilters } from '../../adapters/git/worktree-fast-checkout-plan'
import { asWorktreeMutation, throwIfGitAborted } from '../../adapters/git/worktree-git'
import { managedWorktreeRoots } from './session-worktree-path'

const logger = createLogger('worktree-warm-pool')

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

/** Sweeps any orphaned `.warm-pool` worktrees across default and custom managed roots. */
export async function sweepOrphanedWarmPool(
  activePaths: ReadonlySet<string>,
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
              if (activePaths.has(candidate)) continue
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
