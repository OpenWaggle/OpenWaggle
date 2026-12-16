import type { SessionId } from '@shared/types/brand'
import * as Effect from 'effect/Effect'
import * as FileSystem from 'effect/FileSystem'
import { createLogger } from '../logger'
import { chatFoldersRoot } from '../services/chat-folder-path'
import type {
  forgetChatFolderWorkspace,
  readDeletedSessionChatFolder,
} from '../store/session-details'
import type { SessionDeletionRecord } from '../store/session-details/session-deletion-journal'
import { platformPath, runPlatformEffect } from '../platform/platform-services'
import { realPathAsStored } from './filesystem/real-path-as-stored'
import { isPlatformFailure } from '../platform/platform-file-errors'

const logger = createLogger('sqlite-session-projection/chat-folder')

export interface ChatFolderDisposalDependencies {
  readonly store: {
    readonly readDeletedSessionChatFolder: typeof readDeletedSessionChatFolder
    readonly forgetChatFolderWorkspace: typeof forgetChatFolderWorkspace
  }
  /** Moves the folder to the operating system's Trash; rejects when the system refuses. */
  readonly trashChatFolder: (folderPath: string) => Promise<void>
}

function folderExists(folderPath: string) {
  return runPlatformEffect(
    FileSystem.FileSystem.use((fs) => fs.lstat(folderPath)).pipe(
      Effect.as(true),
      Effect.catchIf(
        (error) => isPlatformFailure(error, 'NotFound'),
        () => Effect.succeed(false),
      ),
    ),
  )
}

/**
 * Whether `folderPath` is in the folder every Chat folder is made in, comparing real paths, so a
 * link there to a folder elsewhere is not. That folder itself is not.
 */
async function isAmongChatFolders(folderPath: string) {
  const path = platformPath()
  try {
    const [root, folder] = await runPlatformEffect(
      Effect.all([realPathAsStored(chatFoldersRoot()), realPathAsStored(folderPath)], {
        concurrency: 'unbounded',
      }),
    )
    const relative = path.relative(root, folder)
    return (
      relative !== '' &&
      relative !== '..' &&
      !relative.startsWith(`..${path.sep}`) &&
      !path.isAbsolute(relative)
    )
  } catch {
    return false
  }
}

/**
 * Moves `folderPath` to the Trash, or answers false when it stays where it is: a path its record
 * names outside the Chat folders is never trashed, as a damaged record could name any folder.
 */
async function trashChatFolderIfAmongChatFolders(
  input: ChatFolderDisposalDependencies,
  folderPath: string,
  sessionId: SessionId,
) {
  if (!(await isAmongChatFolders(folderPath))) {
    logger.warn('Kept a deleted Session’s Chat folder its record places outside the Chat folders', {
      sessionId: String(sessionId),
      folderPath,
      chatFoldersRoot: chatFoldersRoot(),
    })
    return false
  }
  await input.trashChatFolder(folderPath)
  return true
}

/**
 * The deleted Session's own Chat folder goes to the Trash, never away for good (ADR 0076), and its
 * Workspace record goes with it. A folder already gone needs nothing. A folder the Trash refuses,
 * one another Session still works in, or one its record places outside the Chat folders stays
 * where it is, and its path is returned so the person can be told; the Session is deleted either
 * way.
 */
export async function disposeDeletedSessionChatFolder(
  input: ChatFolderDisposalDependencies,
  deletion: Pick<SessionDeletionRecord, 'chatFolderWorkspaceId'>,
  sessionId: SessionId,
) {
  const workspaceId = deletion.chatFolderWorkspaceId
  if (!workspaceId) return null
  const folder = await input.store.readDeletedSessionChatFolder(workspaceId)
  if (!folder) return null
  if (folder.inUse) {
    logger.warn('Kept a deleted Session’s Chat folder another Session works in', {
      sessionId: String(sessionId),
      folderPath: folder.path,
    })
    return folder.path
  }
  let kept = false
  try {
    if (await folderExists(folder.path)) {
      kept = !(await trashChatFolderIfAmongChatFolders(input, folder.path, sessionId))
    }
  } catch (error) {
    kept = true
    logger.warn('Kept a deleted Session’s Chat folder the Trash refused', {
      sessionId: String(sessionId),
      folderPath: folder.path,
      error: String(error),
    })
  }
  await input.store.forgetChatFolderWorkspace(workspaceId)
  return kept ? folder.path : null
}
