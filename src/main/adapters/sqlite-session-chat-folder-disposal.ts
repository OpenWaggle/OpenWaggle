import { lstat } from 'node:fs/promises'
import type { SessionId } from '@shared/types/brand'
import { createLogger } from '../logger'
import type {
  forgetChatFolderWorkspace,
  readDeletedSessionChatFolder,
} from '../store/session-details'
import type { SessionDeletionRecord } from '../store/session-details/session-deletion-journal'

const logger = createLogger('sqlite-session-projection/chat-folder')

export interface ChatFolderDisposalDependencies {
  readonly store: {
    readonly readDeletedSessionChatFolder: typeof readDeletedSessionChatFolder
    readonly forgetChatFolderWorkspace: typeof forgetChatFolderWorkspace
  }
  /** Moves the folder to the operating system's Trash; rejects when the system refuses. */
  readonly trashChatFolder: (folderPath: string) => Promise<void>
}

async function folderExists(folderPath: string) {
  try {
    await lstat(folderPath)
    return true
  } catch (error) {
    if (error instanceof Error && 'code' in error && error.code === 'ENOENT') return false
    throw error
  }
}

/**
 * The deleted Session's own Chat folder goes to the Trash, never away for good (ADR 0075), and its
 * Workspace record goes with it. A folder already gone needs nothing. A folder the Trash refuses,
 * or one another Session still works in, stays where it is, and its path is returned so the
 * person can be told; the Session is deleted either way.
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
    if (await folderExists(folder.path)) await input.trashChatFolder(folder.path)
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
