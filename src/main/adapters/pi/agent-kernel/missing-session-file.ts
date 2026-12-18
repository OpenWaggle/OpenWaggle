import {
  deletedCreatedPiSessionFileMessage,
  deletedPiSessionFileMessage,
  unavailablePiSessionFileMessage,
} from '@shared/domain/pi-session-file-messages'
import type { SessionDetail } from '@shared/types/session'
import * as Effect from 'effect/Effect'
import * as FileSystem from 'effect/FileSystem'
import * as Path from 'effect/Path'
import { logger } from './constants'
import { isNotFound } from '../../../platform/platform-file-errors'

/** A Session's Pi file cannot be used, so nothing is started in its place. */
export class PiSessionFileUnavailableError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'PiSessionFileUnavailableError'
  }
}

/** Whether the projection holds what a Pi file held: a discovered Session, or any projected entry. */
export function hasProjectedEntries(session: SessionDetail) {
  return (
    session.piEntryNodeIdPrefix !== undefined ||
    (session.resumePosition?.piEntryCount ?? 0) > 0 ||
    session.messages.length > 0
  )
}

/**
 * Why a Pi file that could not be found or read is out of reach rather than deleted: its folder
 * is missing (`folder`), or it is a link whose target is missing, or it may not be read (`file`).
 * Undefined when it was deleted from a folder that is there.
 */
export function unavailabilityOf(file: string) {
  return Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem
    const path = yield* Path.Path
    const missing = yield* fs.lstat(file).pipe(
      // Something is there that could not be followed or read.
      Effect.as(false),
      Effect.catch((error) => Effect.succeed(isNotFound(error))),
    )
    if (!missing) return 'file' as const
    const folderThere = yield* fs.exists(path.dirname(file)).pipe(Effect.orElseSucceed(() => false))
    return folderThere ? undefined : ('folder' as const)
  })
}

/** Whether a Pi file is there and may be read: one that may not is out of reach, not opened. */
export function isReadablePiSessionFile(file: string) {
  return FileSystem.FileSystem.use((fs) => fs.access(file, { readable: true })).pipe(
    Effect.as(true),
    Effect.orElseSucceed(() => false),
  )
}

/** What needs the Session's Pi file, as the message names it: `forking`, `compacting`. */
export type PiSessionFileAction =
  | 'forking'
  | 'cloning'
  | 'compacting'
  | 'going to another branch in'

/**
 * Why the Session's Pi file, which could not be found, cannot be used for `action`: its folder is
 * missing, or the file was deleted from it. A discovered Session cannot be continued then; one
 * OpenWaggle created starts a new transcript with its next message.
 */
export function missingPiSessionFileError(
  session: SessionDetail,
  action?: PiSessionFileAction,
  /** A folder a copy may be in that cannot be read: a created Session cannot start over then. */
  unreadableFolder?: string,
) {
  const file = session.piSessionFile?.trim() || `the Pi session file of ${String(session.id)}`
  return unavailabilityOf(file).pipe(
    Effect.map((unavailability) => {
      if (unavailability) {
        return new PiSessionFileUnavailableError(
          unavailablePiSessionFileMessage(file, unavailability),
        )
      }
      if (session.piEntryNodeIdPrefix === undefined && unreadableFolder) {
        return new PiSessionFileUnavailableError(
          unavailablePiSessionFileMessage(file, 'copies', unreadableFolder),
        )
      }
      return new PiSessionFileUnavailableError(
        session.piEntryNodeIdPrefix === undefined
          ? deletedCreatedPiSessionFileMessage(file, action)
          : deletedPiSessionFileMessage(file),
      )
    }),
  )
}

/**
 * Fails when the Session's Pi file cannot be found and a new one under the same Pi session id
 * would replace the history the Session shows (ADR 0051):
 *
 * - a discovered Session, whose history is its Pi file: deleted, or out of reach;
 * - any Session with projected entries whose file's folder is missing, as when it was renamed
 *   away or is on a drive that is not connected. Starting a file would also create the folder.
 *
 * A Session OpenWaggle created whose file was deleted while its folder is there still starts a
 * new transcript.
 */
export function assertNoPiSessionFileToReplace(session: SessionDetail) {
  return Effect.gen(function* () {
    const file = session.piSessionFile?.trim()
    if (!file || !hasProjectedEntries(session)) return
    const unavailability = yield* unavailabilityOf(file)
    if (unavailability) {
      return yield* Effect.fail(
        new PiSessionFileUnavailableError(unavailablePiSessionFileMessage(file, unavailability)),
      )
    }
    if (session.piEntryNodeIdPrefix !== undefined) {
      return yield* Effect.fail(
        new PiSessionFileUnavailableError(deletedPiSessionFileMessage(file)),
      )
    }
  })
}

const sessionsWarnedForLostTranscript = new Set<string>()

/**
 * No file is expected before a Session's first assistant reply: Pi writes its file lazily, so a
 * first run aborted before replying leaves none. Once the Session holds an assistant reply, a
 * missing file means the transcript is gone and the run starts over without it. Logged once per
 * Session, because every Pi operation on it would repeat the search.
 */
export function warnIfTranscriptLost(session: SessionDetail) {
  if (!session.messages.some((message) => message.role === 'assistant')) return
  const sessionId = String(session.id)
  if (sessionsWarnedForLostTranscript.has(sessionId)) return
  sessionsWarnedForLostTranscript.add(sessionId)
  logger.warn('Session Pi transcript file is missing; starting a new transcript', {
    sessionId,
    piSessionId: session.piSessionId,
    piSessionFile: session.piSessionFile,
  })
}
