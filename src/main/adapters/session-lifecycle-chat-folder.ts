import type * as SqlClient from 'effect/sql/SqlClient'
import { type ChatLifecycleCommand, chatFirstMessage } from '@shared/types/session-lifecycle'
import * as Effect from 'effect/Effect'
import * as FileSystem from 'effect/FileSystem'
import * as Path from 'effect/Path'
import { chatFolderName, endsLikeChatFolderOf } from '../domain/chats/chat-folder-name'
import { SessionLifecyclePreparationError } from '../errors'
import { createLogger } from '../logger'
import type { SessionLifecycleWorkspacePlan } from '../ports/session-lifecycle-repository'
import { chatFoldersRoot } from '../services/chat-folder-path'
import { platformPath, runPlatformEffect } from '../platform/platform-services'
import { removeEmptyFolder } from './git/platform-files'
import { failureMessage, isPlatformFailure } from '../platform/platform-file-errors'

/**
 * A Chat folder is its owner's alone, with what is copied and written into it, and so is the
 * folder Chat folders are made in, whose names hold the first words of each Chat.
 */
const CHAT_FOLDER_MODE = 0o700

/** Makes `chatFoldersRoot()` its owner's alone, in a `~/.openwaggle` made with the default mode. */
function makeChatFoldersRoot() {
  return Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem
    const path = yield* Path.Path
    const root = chatFoldersRoot()
    yield* fs.makeDirectory(path.dirname(root), { recursive: true })
    yield* fs.makeDirectory(root, { mode: CHAT_FOLDER_MODE }).pipe(
      Effect.catchIf(
        (error) => isPlatformFailure(error, 'AlreadyExists'),
        () => Effect.void,
      ),
    )
  })
}

/**
 * Makes the folder a new Chat works in (ADR 0076), named from the message it starts with, readable
 * by its owner alone. The name ends with the Session's id, so a folder that is already there is
 * never adopted. The folder Chat folders are made in is made readable by its owner alone too when
 * it is not there yet; one that is there keeps the mode it has.
 */
export function makeChatFolder(
  command: ChatLifecycleCommand,
  sessionId: string,
  onFolder: (folderPath: string) => void,
) {
  const path = platformPath()
  const folderPath = path.join(
    chatFoldersRoot(),
    chatFolderName({
      createdAt: new Date(),
      firstMessage: chatFirstMessage(command),
      sessionId,
    }),
  )
  return Effect.tryPromise({
    try: async () => {
      await runPlatformEffect(
        Effect.andThen(
          makeChatFoldersRoot(),
          FileSystem.FileSystem.use((fs) =>
            fs.makeDirectory(folderPath, { mode: CHAT_FOLDER_MODE }),
          ),
        ),
      )
      onFolder(folderPath)
      return folderPath
    },
    catch: (cause) =>
      new SessionLifecyclePreparationError({ operation: 'make-chat-folder', cause }),
  })
}

/** Removes a Chat folder nothing was written to; one that holds anything is left alone. */
export function removeEmptyChatFolder(folderPath: string | undefined) {
  if (!folderPath) return Effect.void
  return Effect.promise(() =>
    runPlatformEffect(FileSystem.FileSystem.use((fs) => removeEmptyFolder(fs, folderPath))).catch(
      () => undefined,
    ),
  )
}

const logger = createLogger('session-lifecycle/chat-folder')

/** The folders in `chatFoldersRoot()` whose names end as `sessionId`'s Chat folder's does. */
function foldersEndingLikeChatFolderOf(sessionId: string) {
  const path = platformPath()
  const root = chatFoldersRoot()
  return Effect.promise(() =>
    runPlatformEffect(FileSystem.FileSystem.use((fs) => fs.readDirectory(root))).then(
      (names) =>
        names
          .filter((name) => endsLikeChatFolderOf(name, sessionId))
          .map((name) => path.join(root, name)),
      (error: unknown) => {
        if (!isPlatformFailure(error, 'NotFound')) {
          logger.warn('Could not list the Chat folders to recover an unfinished create.', {
            sessionId,
            error: failureMessage(error),
          })
        }
        return []
      },
    ),
  )
}

/**
 * Removes the empty Chat folder a create made for `sessionId` when the Host stopped before the
 * commit, which leaves only the Pi file in its attempt. Another Chat's folder can end with the same
 * short id, so a folder a Workspace names stays, and `rmdir` leaves any folder that holds
 * something.
 */
export function removeUncommittedChatFolder(sql: SqlClient.SqlClient, sessionId: string) {
  return Effect.gen(function* () {
    for (const folderPath of yield* foldersEndingLikeChatFolderOf(sessionId)) {
      const named = yield* sql`
        SELECT 1 FROM workspace_resources WHERE working_path = ${folderPath} LIMIT 1
      `
      if (named.length === 0) yield* removeEmptyChatFolder(folderPath)
    }
  })
}

export function provisionedChatFolder(plan: SessionLifecycleWorkspacePlan) {
  return plan.mode === 'provisioned' && plan.workspace.kind === 'chat-folder'
    ? plan.workspace.workingPath
    : undefined
}

/**
 * A Chat works in its own new folder, a Workspace resource that belongs to no project. Its
 * settings are read at that empty folder, which holds no project configuration, so every
 * project-keyed setting falls back to the app-wide one (ADR 0076).
 */
export function chatFolderWorkspacePlan(workspaceId: string, folderPath: string) {
  return {
    mode: 'provisioned',
    workspace: {
      id: workspaceId,
      projectPath: null,
      kind: 'chat-folder',
      workingPath: folderPath,
      lifecycleState: 'ready',
    },
  } as const satisfies SessionLifecycleWorkspacePlan
}
