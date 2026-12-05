import type { ChatFolderFiles } from '@shared/types/chat-folder'
import * as Effect from 'effect/Effect'
import { ChatFolderFilesRepository } from '../ports/chat-folder-files-repository'
import { listChatFolderFiles } from './chat-folder-file-listing'
import { requireArgCount, validateSessionId } from './host-ui-session-operation-validation'

/**
 * `[sessionId]`: the files in the Chat folder the Session works in, or else the one it owns, for
 * the header's Files button, or null when it has neither (ADR 0076).
 */
export function readChatFolderFiles(args: readonly unknown[]) {
  return Effect.gen(function* () {
    yield* requireArgCount(args, 1)
    const sessionId = yield* validateSessionId(args[0])
    const folder = yield* (yield* ChatFolderFilesRepository).findForSession(sessionId)
    if (folder === null) return null
    const files = yield* Effect.tryPromise({
      try: () => listChatFolderFiles(folder.path, folder.attachedFileNames),
      catch: (cause) => new Error('Failed to list the Chat folder.', { cause }),
    })
    return {
      path: folder.path,
      workingHere: folder.workingHere,
      ...files,
    } satisfies ChatFolderFiles
  })
}
