import * as Effect from 'effect/Effect'
import * as FileSystem from 'effect/FileSystem'
import * as Option from 'effect/Option'
import * as Path from 'effect/Path'
import { runPlatformEffect } from '../platform/platform-services'
import { fileModifiedMs, fileSizeBytes } from '../platform/platform-file-errors'

const HOUR_MS = 60 * 60 * 1000
/** A download untouched this long is not in progress: an active one writes every chunk. */
export const ORPHANED_MODEL_DOWNLOAD_MIN_AGE_MS = HOUR_MS

/**
 * The temporary file Transformers.js streams a model download into before it renames it into
 * place (`FileCache.put`): `<file>.tmp.<pid or Date.now()>.<random uint32 in base 36>`. An
 * interrupted download (quit, crash, sleep) leaves it behind, such as a 146 MB
 * `decoder_model_merged.onnx.tmp.76206.l1lcuz` of Whisper.
 */
const MODEL_DOWNLOAD_TEMP_NAME = /\.tmp\.(\d+)\.[0-9a-z]+$/u

const NO_ENTRIES: readonly FileSystem.DirectoryEntry[] = []

export interface ModelDownloadTempFile {
  readonly name: string
  readonly modifiedAtMs: number
}

/** Whether a file under `models/` is a temporary download nothing is writing anymore. */
export function isOrphanedModelDownload(
  file: ModelDownloadTempFile,
  now: number,
  currentPid: number,
) {
  const match = MODEL_DOWNLOAD_TEMP_NAME.exec(file.name)
  if (!match) return false
  // This process may still be writing it, however slowly.
  if (Number(match[1]) === currentPid) return false
  return now - file.modifiedAtMs >= ORPHANED_MODEL_DOWNLOAD_MIN_AGE_MS
}

export interface ModelDownloadSweepResult {
  readonly removedFiles: number
  readonly removedBytes: number
}

/**
 * Remove orphaned model download temporaries anywhere under `modelsRoot`. Only regular files are
 * considered and symbolic links are never followed. A missing root is an empty sweep.
 */
export function sweepOrphanedModelDownloads(
  modelsRoot: string,
  now: number,
  currentPid: number = process.pid,
) {
  return runPlatformEffect(
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem
      const path = yield* Path.Path
      let removedFiles = 0
      let removedBytes = 0
      const pending = [modelsRoot]
      while (true) {
        const directory = pending.pop()
        if (directory === undefined) break
        const entries = yield* fs
          .readDirectoryEntries(directory)
          .pipe(Effect.orElseSucceed(() => NO_ENTRIES))
        for (const entry of entries) {
          const entryPath = path.join(directory, entry.name)
          if (entry.type === 'Directory') {
            pending.push(entryPath)
            continue
          }
          if (entry.type !== 'File' || !MODEL_DOWNLOAD_TEMP_NAME.test(entry.name)) continue
          const stats = yield* fs.lstat(entryPath).pipe(Effect.option)
          if (Option.isNone(stats) || stats.value.type !== 'File') continue
          const file = { name: entry.name, modifiedAtMs: fileModifiedMs(stats.value) }
          if (!isOrphanedModelDownload(file, now, currentPid)) continue
          const removed = yield* fs.remove(entryPath).pipe(
            Effect.as(true),
            Effect.orElseSucceed(() => false),
          )
          if (!removed) continue
          removedFiles += 1
          removedBytes += fileSizeBytes(stats.value)
        }
      }
      const result: ModelDownloadSweepResult = { removedFiles, removedBytes }
      return result
    }),
  )
}
