import path from 'node:path'
import { joinedNames } from './main-bundle-dirname-joins'
import { disallowedTopLevelRequires } from './main-bundle-requires'
import { MAIN_WORKER_ENTRIES } from './vite/main-worker-entries'

/** The main build's output, as `check:main-bundle` reads it from `out/main`. */
export interface MainBuildOutput {
  /** Every file name directly in `out/main`. */
  readonly emitted: ReadonlySet<string>
  /** The main chunks, relative to `out/main` (the chunk manifest). */
  readonly chunks: readonly string[]
  readonly read: (file: string) => string
}

function missingEntries(build: MainBuildOutput) {
  return MAIN_WORKER_ENTRIES.filter((worker) => !build.emitted.has(worker.fileName)).map(
    (worker) =>
      `out/main/${worker.fileName} is missing; the main build must emit ${path.relative(process.cwd(), worker.entry)}.`,
  )
}

function misplacedChunks(build: MainBuildOutput) {
  return build.chunks
    .filter((chunk) => path.posix.dirname(chunk) !== '.')
    .map(
      (chunk) =>
        `out/main/${chunk} is not beside the worker entries; the app finds them through __dirname, ` +
        'so emit main chunks directly in out/main or start the entries from the right directory.',
    )
}

/**
 * An entry loads its packages on use too: a hoisted require would load every parser at start, and a
 * child script that requires a package at its top level would no longer be a file of its own.
 */
function hoistedRequires(build: MainBuildOutput) {
  return MAIN_WORKER_ENTRIES.filter((worker) => build.emitted.has(worker.fileName)).flatMap(
    (worker) => {
      const disallowed = disallowedTopLevelRequires(build.read(worker.fileName), [])
      return disallowed.length === 0
        ? []
        : [
            `out/main/${worker.fileName} requires ${disallowed.join(', ')} at its top level; ` +
              'import them where they are used, so the worker loads only what its job needs.',
          ]
    },
  )
}

/**
 * Each entry is started where the build put it: the main bundle joins a `main-directory` entry's
 * name onto `__dirname` (a worker thread's, a child script's, and a user-node script's before the
 * Host names its unpacked copy), and an `other-worker` entry's onto a directory (the OCR entry's onto the
 * parser entry's, which another check holds to `__dirname`) to hand the path over.
 */
function unstartedEntries(build: MainBuildOutput) {
  const joined = build.chunks.map((chunk) => joinedNames(build.read(chunk)))
  const fromDirname = new Set(joined.flatMap((names) => [...names.fromDirname]))
  const fromAnyDirectory = new Set(joined.flatMap((names) => [...names.fromAnyDirectory]))
  return MAIN_WORKER_ENTRIES.flatMap((worker) => {
    if (worker.startedFrom === 'main-directory') {
      return fromDirname.has(worker.fileName)
        ? []
        : [
            `No main chunk starts ${worker.fileName} at path.join(__dirname, …); the app would look for it ` +
              'somewhere the build did not put it.',
          ]
    }
    return fromAnyDirectory.has(worker.fileName)
      ? []
      : [
          `No main chunk joins ${worker.fileName} onto a directory, so nothing hands its path to the worker that starts it.`,
        ]
  })
}

/**
 * What `check:main-bundle` requires of the main process's worker and child script entries
 * (scripts/vite/main-worker-entries.ts): each is emitted, beside every main chunk (a chunk in a
 * subdirectory would look for the entries there), loads nothing at its top level but Node
 * built-ins, and is started from where it is. Every other gate but a packaged parse stays green
 * when one of these breaks.
 */
export function mainWorkerEntryFailures(build: MainBuildOutput) {
  return [
    ...missingEntries(build),
    ...misplacedChunks(build),
    ...hoistedRequires(build),
    ...unstartedEntries(build),
  ]
}

/** The worker entry files, for the checks every main file gets (source maps). */
export const MAIN_WORKER_FILES = MAIN_WORKER_ENTRIES.map((worker) => worker.fileName)
