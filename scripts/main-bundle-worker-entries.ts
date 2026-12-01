import path from 'node:path'
import { MAIN_WORKER_ENTRIES } from './vite/main-worker-entries'

/**
 * What `check:main-bundle` requires of the main process's worker entries
 * (scripts/vite/main-worker-entries.ts). The app starts each from `path.join(__dirname, fileName)`
 * in the main bundle, so each must be emitted, and every main chunk must sit directly in `out/main`
 * beside them: a chunk in a subdirectory would look for the entries there, and every gate but a
 * packaged parse would stay green.
 */
export function mainWorkerEntryFailures(
  emittedFiles: ReadonlySet<string>,
  mainChunkFiles: readonly string[],
) {
  const failures: string[] = []
  for (const worker of MAIN_WORKER_ENTRIES) {
    if (!emittedFiles.has(worker.fileName)) {
      failures.push(
        `out/main/${worker.fileName} is missing; the main build must emit ${path.relative(process.cwd(), worker.entry)}.`,
      )
    }
  }
  for (const chunk of mainChunkFiles) {
    if (path.posix.dirname(chunk) !== '.') {
      failures.push(
        `out/main/${chunk} is not beside the worker entries; the app finds them through __dirname, ` +
          'so emit main chunks directly in out/main or start the entries from the right directory.',
      )
    }
  }
  return failures
}

/** The worker entry files, for the checks every main file gets (source maps, top-level requires). */
export const MAIN_WORKER_FILES = MAIN_WORKER_ENTRIES.map((worker) => worker.fileName)
