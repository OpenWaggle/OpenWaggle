import type { SessionDetail } from '@shared/types/session'

/**
 * For a Session the person moved from Chats to a project (ADR 0075): where the files it made as a
 * chat are, since the move copies nothing. It goes in the Run's Session directories section
 * (`openwaggle_session_directories`), once per Run from the first Run after the move.
 */
export function movedChatFolderSystemPrompt(session: Pick<SessionDetail, 'movedFromChat'>) {
  const chatFolderPath = session.movedFromChat?.chatFolderPath
  if (!chatFolderPath) return []
  return [
    [
      '## Files from before this Session moved to its project',
      `This Session started as a chat and was moved to this project. Files it created before the move are still in its chat folder, ${JSON.stringify(chatFolderPath)}, and were not copied here. Read them there when you need them.`,
    ].join('\n'),
  ]
}
