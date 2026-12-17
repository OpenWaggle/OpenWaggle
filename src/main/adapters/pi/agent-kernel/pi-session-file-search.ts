import { getAgentDir } from '@earendil-works/pi-coding-agent'
import type { SessionDetail } from '@shared/types/session'
import * as Effect from 'effect/Effect'
import * as FileSystem from 'effect/FileSystem'
import * as Path from 'effect/Path'
import { platformPath, runPlatformEffect } from '../../../platform/platform-services'
import { resolvePiSessionDirectory } from '../pi-session-directory'
import { physicalPathOf } from '../pi-session-project-paths'
import { logger } from './constants'
import { loggedErrorCode } from './logged-error-code'
import { isReadablePiSessionFile, unavailabilityOf } from './missing-session-file'
import { fileModifiedMs, isNotFound } from '../../../platform/platform-file-errors'

/*
 * Finding a Session's Pi files: the folders `pi` keeps them in, and the file of the Session's own
 * Pi session among them.
 */

function piSessionFilesIn(directory: string, piSessionId: string) {
  return Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem
    const path = yield* Path.Path
    // Exact id match: Pi allows `_` in session ids, so `<time>_review_<id>.jsonl` also ends with
    // `_<id>.jsonl` but belongs to another Pi session. Every file is listed, readable or not.
    const names = yield* fs.readDirectory(directory)
    return names
      .filter((name) => piSessionIdOfFile(name) === piSessionId)
      .map((name) => path.join(directory, name))
  }).pipe(
    Effect.catch((error) =>
      Effect.sync(() => {
        if (!isNotFound(error)) {
          logger.warn('Could not list a Pi session directory', {
            directory,
            code: loggedErrorCode(error),
          })
        }
        const none: readonly string[] = []
        return none
      }),
    ),
  )
}

function modifiedAt(file: string) {
  return FileSystem.FileSystem.use((fs) => fs.stat(file)).pipe(
    Effect.map(fileModifiedMs),
    Effect.orElseSucceed(() => Number.NEGATIVE_INFINITY),
  )
}

/**
 * The directory Pi keeps `cwd`'s session files in, computed without creating it: a configured
 * session directory (`resolvePiSessionDirectory`), otherwise Pi's default folder for `cwd`.
 */
export function piSessionDirectoryFor(cwd: string) {
  const configured = resolvePiSessionDirectory(cwd)
  if (configured) return configured
  const path = platformPath()
  const safePath = `--${path
    .resolve(cwd)
    .replace(/^[/\\]/, '')
    .replace(/[/\\:]/g, '-')}--`
  return path.join(getAgentDir(), 'sessions', safePath)
}

type PiSessionFileLocation = Pick<
  SessionDetail,
  'piSessionFile' | 'piSessionId' | 'projectPath' | 'worktreePath'
>

const PI_SESSION_FILE_EXTENSION = '.jsonl'

/**
 * The Pi session id a Pi session file belongs to, read from its name.
 *
 * Pi names every session file `<creation time>_<Pi session id>.jsonl`, and the creation time holds
 * no underscore. A path that does not follow that convention identifies no Pi session.
 */
export function piSessionIdOfFile(file: string) {
  const name = platformPath().basename(file)
  if (!name.endsWith(PI_SESSION_FILE_EXTENSION)) return undefined
  const separator = name.indexOf('_')
  if (separator < 0) return undefined
  const piSessionId = name.slice(separator + 1, -PI_SESSION_FILE_EXTENSION.length)
  return piSessionId || undefined
}

/**
 * Every file that holds a transcript of the Session's Pi session id, newest first.
 *
 * Looks in the folders of its run directory, recorded path, checkout and worktree, as it moves.
 * See {@link findExistingPiSessionFile} for why a transcript can live outside the recorded path.
 * Only files named for the Session's own Pi session id are returned, never another session's.
 */
export function findPiSessionFiles(session: PiSessionFileLocation, runDirectory?: string) {
  return runPlatformEffect(piSessionFilesOf(session, runDirectory))
}

function piSessionFilesOf(session: PiSessionFileLocation, runDirectory?: string) {
  return Effect.gen(function* () {
    const piSessionId = session.piSessionId
    if (!piSessionId) return []
    const directories = yield* piSessionSearchDirectoriesOf(session, runDirectory)
    const listed = yield* Effect.forEach(
      directories,
      (directory) => piSessionFilesIn(directory, piSessionId),
      { concurrency: 'unbounded' },
    )
    const candidates = yield* Effect.forEach(
      listed.flat(),
      (file) => modifiedAt(file).pipe(Effect.map((modified) => ({ file, modified }))),
      { concurrency: 'unbounded' },
    )
    // The newest file is the one the last run wrote; earlier ones are abandoned copies.
    return candidates
      .toSorted((left, right) => right.modified - left.modified)
      .map((candidate) => candidate.file)
  })
}

// The folders `findPiSessionFiles` looks in for the Session's Pi files.
export function piSessionSearchDirectories(session: PiSessionFileLocation, runDirectory?: string) {
  return runPlatformEffect(piSessionSearchDirectoriesOf(session, runDirectory))
}

function piSessionSearchDirectoriesOf(session: PiSessionFileLocation, runDirectory?: string) {
  return Effect.gen(function* () {
    const path = yield* Path.Path
    const directories = new Set<string>()
    // A folder's files may be under its path or the one it resolves to, as `pi` files them.
    const addFolder = (folder: string) =>
      Effect.map(physicalPathOf(folder), (physical) => {
        directories.add(piSessionDirectoryFor(folder))
        directories.add(piSessionDirectoryFor(physical))
      })
    if (runDirectory) yield* addFolder(runDirectory)
    if (session.piSessionFile) directories.add(path.dirname(session.piSessionFile))
    if (session.projectPath) yield* addFolder(session.projectPath)
    const worktreePath = session.worktreePath?.trim()
    if (worktreePath) yield* addFolder(worktreePath)
    return [...directories]
  })
}

/**
 * Finds the Pi file a Session's transcript lives in, which may be another than the recorded one:
 * an earlier first run wrote its own file, by Pi session id, in the run directory's Pi folder, and
 * a Host that stopped before the run's snapshot was saved left the Session pointing at a file that
 * was never written. Starting a fresh manager then silently drops the whole conversation, so look
 * for that file first, with {@link findPiSessionFiles}. Only a file that may be read is found, and
 * only when the recorded file is gone from a folder that is there: one out of reach (its folder
 * missing or not searchable, or the file unreadable) is never replaced by an older copy.
 */
export function findExistingPiSessionFile(session: PiSessionFileLocation, runDirectory?: string) {
  return runPlatformEffect(existingPiSessionFile(session, runDirectory))
}

export function existingPiSessionFile(session: PiSessionFileLocation, runDirectory?: string) {
  return Effect.gen(function* () {
    const recorded = session.piSessionFile
    if (recorded && (yield* isReadablePiSessionFile(recorded))) return recorded
    if (recorded && (yield* unavailabilityOf(recorded))) return undefined
    for (const file of yield* piSessionFilesOf(session, runDirectory)) {
      if (yield* isReadablePiSessionFile(file)) return file
    }
    return undefined
  })
}
