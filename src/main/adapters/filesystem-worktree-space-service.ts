import * as Effect from 'effect/Effect'
import * as FileSystem from 'effect/FileSystem'
import * as Layer from 'effect/Layer'
import * as Option from 'effect/Option'
import * as Path from 'effect/Path'
import { createLogger } from '../logger'
import { platformPath, runPlatformEffect } from '../platform/platform-services'
import {
  type WorktreeSpaceMeasurement,
  WorktreeSpaceService,
} from '../ports/worktree-space-service'

const logger = createLogger('worktree-space')

/** A measurement is reused for an hour; the page measures again when it is opened after that. */
export const WORKTREE_SPACE_CACHE_MS = 3_600_000
/** POSIX `st_blocks` counts 512-byte units whatever the file system's block size. */
const STAT_BLOCK_BYTES = 512
/** Parallel `lstat` calls within one walk; walks themselves run one at a time. */
const LSTAT_CONCURRENCY = 32

interface WalkState {
  bytes: number
  readonly device: bigint
}

function allocatedBytes(info: FileSystem.File.Info) {
  const blocks = Option.getOrUndefined(info.blocks)
  // Windows reports no blocks; the size is the best estimate there.
  return blocks !== undefined && blocks > 0n ? Number(blocks) * STAT_BLOCK_BYTES : Number(info.size)
}

function skipped(message: string, path: string, error: unknown) {
  return Effect.sync(() => {
    logger.debug(message, {
      path,
      error: error instanceof Error ? error.message : String(error),
    })
  })
}

function measureEntry(fs: FileSystem.FileSystem, entryPath: string, state: WalkState) {
  return fs.lstat(entryPath).pipe(
    Effect.map((info) => {
      // Another file system mounted inside is not freed by removing this folder.
      if (info.dev !== state.device) return null
      if (info.type === 'Directory') {
        state.bytes += allocatedBytes(info)
        return entryPath
      }
      // A file hard-linked from elsewhere (a package store) keeps its blocks after removal.
      if (Option.getOrElse(info.nlink, () => 1n) <= 1n) state.bytes += allocatedBytes(info)
      return null
    }),
    Effect.catch((error) =>
      Effect.as(skipped('Skipped an entry while measuring a worktree', entryPath, error), null),
    ),
  )
}

function readEntries(fs: FileSystem.FileSystem, directory: string) {
  return fs
    .readDirectory(directory)
    .pipe(
      Effect.catch((error) =>
        Effect.as(skipped('Skipped a folder while measuring a worktree', directory, error), []),
      ),
    )
}

/** Reclaimable space of one folder: blocks of everything in it that is not linked from elsewhere. */
export function measureReclaimableBytes(root: string) {
  return runPlatformEffect(
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem
      const path = yield* Path.Path
      const rootInfo = yield* fs.lstat(root)
      if (rootInfo.type !== 'Directory') return 0
      const state: WalkState = { bytes: allocatedBytes(rootInfo), device: rootInfo.dev }
      const pending = [root]
      while (pending.length > 0) {
        const directory = pending.pop()
        if (directory === undefined) break
        const names = yield* readEntries(fs, directory)
        const folders = yield* Effect.forEach(
          names,
          (name) => measureEntry(fs, path.join(directory, name), state),
          { concurrency: LSTAT_CONCURRENCY },
        )
        for (const folder of folders) if (folder !== null) pending.push(folder)
      }
      return state.bytes
    }),
  )
}

/**
 * The Session Host's measurements, cached for `WORKTREE_SPACE_CACHE_MS`. Walks run one at a time,
 * so opening Settings with many worktrees reads one tree after another rather than all at once.
 */
export function createWorktreeSpaceService(
  options: { readonly now?: () => number; readonly measure?: typeof measureReclaimableBytes } = {},
) {
  const now = options.now ?? Date.now
  const measureFolder = options.measure ?? measureReclaimableBytes
  const cache = new Map<string, WorktreeSpaceMeasurement>()
  const inFlight = new Map<string, Promise<WorktreeSpaceMeasurement>>()
  let queue: Promise<unknown> = Promise.resolve()
  /** Bumped by `forget`, so a walk that started before a removal does not cache a stale size. */
  const generations = new Map<string, number>()

  const fresh = (worktreePath: string) => {
    const known = cache.get(worktreePath)
    return known && now() - known.measuredAt < WORKTREE_SPACE_CACHE_MS ? known : null
  }

  const measure = (worktreePath: string) => {
    const known = fresh(worktreePath)
    if (known) return Promise.resolve(known)
    const running = inFlight.get(worktreePath)
    if (running) return running
    const generation = generations.get(worktreePath) ?? 0
    const next = queue
      .catch(() => undefined)
      .then(async () => {
        const reclaimableBytes = await measureFolder(worktreePath)
        const measurement = { reclaimableBytes, measuredAt: now() }
        if ((generations.get(worktreePath) ?? 0) === generation) {
          cache.set(worktreePath, measurement)
        }
        return measurement
      })
      .finally(() => {
        if (inFlight.get(worktreePath) === next) inFlight.delete(worktreePath)
      })
    queue = next
    inFlight.set(worktreePath, next)
    return next
  }

  return WorktreeSpaceService.of({
    measure: (worktreePath) =>
      Effect.tryPromise({
        try: () => measure(platformPath().resolve(worktreePath)),
        catch: (cause) => new Error(`Could not measure ${worktreePath}.`, { cause }),
      }),
    cached: (worktreePath) => Effect.sync(() => fresh(platformPath().resolve(worktreePath))),
    forget: (worktreePath) =>
      Effect.sync(() => {
        const resolved = platformPath().resolve(worktreePath)
        cache.delete(resolved)
        inFlight.delete(resolved)
        generations.set(resolved, (generations.get(resolved) ?? 0) + 1)
      }),
  })
}

export const WorktreeSpaceServiceLive = Layer.sync(WorktreeSpaceService, () =>
  createWorktreeSpaceService(),
)
