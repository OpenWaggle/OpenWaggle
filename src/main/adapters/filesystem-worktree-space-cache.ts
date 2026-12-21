import { Schema, safeDecodeUnknown } from '@shared/schema'
import * as Effect from 'effect/Effect'
import * as FileSystem from 'effect/FileSystem'
import * as Option from 'effect/Option'
import * as Path from 'effect/Path'
import { createLogger } from '../logger'
import { isNotFound, withFileSystem } from '../platform/platform-file-errors'
import { platformPath, runPlatformEffect } from '../platform/platform-services'
import type { WorktreeSpaceMeasurement } from '../ports/worktree-space-service'
import { WorktreeSpaceWalkCancelledError } from './filesystem-worktree-space-worker-client'

const logger = createLogger('worktree-space-cache')
const FILE_MODE = 0o600
const DIRECTORY_MODE = 0o700
const SPACE_CACHE_MAX_ENTRIES = 1_000
const STAT_BLOCK_BYTES = 512
const LSTAT_CONCURRENCY = 32
const EMPTY_NAMES: readonly string[] = []

const storedCacheSchema = Schema.Struct({
  version: Schema.Literal(1),
  entries: Schema.Array(
    Schema.Struct({
      path: Schema.String,
      reclaimableBytes: Schema.Number,
      measuredAt: Schema.Number,
    }),
  ),
})

export interface WalkWaiter {
  readonly resolve: (value: WorktreeSpaceMeasurement) => void
  readonly reject: (error: unknown) => void
  readonly cleanup: () => void
}

export interface QueuedWalk {
  readonly worktreePath: string
  readonly generation: number
  priority: 'foreground' | 'background'
  readonly waiters: Set<WalkWaiter>
}

export function settleWalk(item: QueuedWalk, value?: WorktreeSpaceMeasurement, error?: unknown) {
  for (const waiter of [...item.waiters]) {
    item.waiters.delete(waiter)
    waiter.cleanup()
    if (value !== undefined) waiter.resolve(value)
    else waiter.reject(error)
  }
}

export function attachWalkWaiter(item: QueuedWalk, onOrphaned: () => void, signal?: AbortSignal) {
  if (signal?.aborted) return Promise.reject(new WorktreeSpaceWalkCancelledError())
  return new Promise<WorktreeSpaceMeasurement>((resolve, reject) => {
    const onAbort = () => {
      item.waiters.delete(waiter)
      waiter.cleanup()
      reject(new WorktreeSpaceWalkCancelledError())
      if (item.waiters.size === 0) onOrphaned()
    }
    const waiter: WalkWaiter = {
      resolve,
      reject,
      cleanup: () => signal?.removeEventListener('abort', onAbort),
    }
    item.waiters.add(waiter)
    signal?.addEventListener('abort', onAbort, { once: true })
  })
}

function allocatedBytes(info: FileSystem.File.Info) {
  const blocks = Option.getOrUndefined(info.blocks)
  return blocks !== undefined && blocks > 0n ? Number(blocks) * STAT_BLOCK_BYTES : Number(info.size)
}

/** Reclaimable space of one folder: blocks of everything in it that is not linked from elsewhere. */
export function measureReclaimableBytes(root: string) {
  return runPlatformEffect(
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem
      const path = yield* Path.Path
      const rootInfo = yield* fs.lstat(root)
      if (rootInfo.type !== 'Directory') return 0
      const state = { bytes: allocatedBytes(rootInfo), device: rootInfo.dev }
      const pending = [root]
      while (pending.length > 0) {
        const directory = pending.pop()
        if (directory === undefined) break
        const names = yield* fs
          .readDirectory(directory)
          .pipe(Effect.catch(() => Effect.succeed(EMPTY_NAMES)))
        const folders = yield* Effect.forEach(
          names,
          (name) => {
            const entryPath = path.join(directory, name)
            return fs.lstat(entryPath).pipe(
              Effect.map((info) => {
                if (info.dev !== state.device) return null
                if (info.type === 'Directory') {
                  state.bytes += allocatedBytes(info)
                  return entryPath
                }
                if (Option.getOrElse(info.nlink, () => 1n) <= 1n) {
                  state.bytes += allocatedBytes(info)
                }
                return null
              }),
              Effect.catch(() => Effect.succeed(null)),
            )
          },
          { concurrency: LSTAT_CONCURRENCY },
        )
        for (const folder of folders) if (folder !== null) pending.push(folder)
      }
      return state.bytes
    }),
  )
}

export async function readPersistedWorktreeSpaceCache(file: string) {
  const empty = new Map<string, WorktreeSpaceMeasurement>()
  let parsed: unknown
  try {
    parsed = JSON.parse(await withFileSystem((fs) => fs.readFileString(file, 'utf8')))
  } catch (error) {
    if (!isNotFound(error)) {
      logger.warn('Ignoring an unreadable worktree space cache', {
        error: error instanceof Error ? error.message : String(error),
      })
    }
    return empty
  }
  const decoded = safeDecodeUnknown(storedCacheSchema, parsed)
  if (!decoded.success) {
    logger.warn('Ignoring an invalid worktree space cache', { issues: decoded.issues })
    return empty
  }
  for (const entry of decoded.data.entries) {
    if (
      Number.isFinite(entry.reclaimableBytes) &&
      entry.reclaimableBytes >= 0 &&
      Number.isFinite(entry.measuredAt)
    ) {
      empty.set(platformPath().resolve(entry.path), {
        reclaimableBytes: entry.reclaimableBytes,
        measuredAt: entry.measuredAt,
      })
    }
  }
  return empty
}

export async function writePersistedWorktreeSpaceCache(
  file: string,
  cache: ReadonlyMap<string, WorktreeSpaceMeasurement>,
) {
  const entries = [...cache.entries()]
    .sort((left, right) => right[1].measuredAt - left[1].measuredAt)
    .slice(0, SPACE_CACHE_MAX_ENTRIES)
    .map(([worktreePath, measurement]) => ({
      path: worktreePath,
      reclaimableBytes: measurement.reclaimableBytes,
      measuredAt: measurement.measuredAt,
    }))
  const payload = { version: 1, entries } satisfies typeof storedCacheSchema.Type
  await withFileSystem((fs) =>
    fs.makeDirectory(platformPath().dirname(file), { recursive: true, mode: DIRECTORY_MODE }),
  )
  const temporary = `${file}.${globalThis.crypto.randomUUID()}.tmp`
  try {
    await withFileSystem((fs) =>
      fs.writeFileString(temporary, `${JSON.stringify(payload)}\n`, { mode: FILE_MODE }),
    )
    await withFileSystem((fs) => fs.rename(temporary, file))
  } catch (error) {
    await withFileSystem((fs) => fs.remove(temporary, { force: true })).catch(() => undefined)
    throw error
  }
}
