import type { SessionId } from '@shared/types/brand'
import type { ThinkingLevel } from '@shared/types/settings'
import { lockDraftForFirstSend } from '@/features/chat/state/draft-first-send-lock'
import { withForegroundSend } from '@/features/chat/state/foreground-send-store'
import {
  DEFAULT_THINKING_LEVEL_TARGET,
  draftThinkingLevel,
  settledThinkingLevelWrites,
} from '@/features/chat/state/session-thinking-level-writes'

export type CreateChat = (firstMessage: string, thinkingLevel?: ThinkingLevel) => Promise<SessionId>

interface FirstChatDeps {
  readonly defaultThinkingLevel?: ThinkingLevel
  readonly readDefaultThinkingLevel?: () => ThinkingLevel | undefined
}

/**
 * Creates a new Chat from a draft with no project, its folder named from `firstMessage` (ADR
 * 0075), then hands it to `deliver` for its first Run. Like a project draft's first send, it locks
 * the draft's settings first and starts the Chat at the thinking level the draft showed.
 */
export async function sendFirstChatMessage(
  deps: FirstChatDeps,
  createChat: CreateChat,
  firstMessage: string,
  deliver: (sessionId: SessionId) => Promise<void>,
) {
  const releaseDraft = lockDraftForFirstSend(null)
  try {
    await settledThinkingLevelWrites(DEFAULT_THINKING_LEVEL_TARGET)
    const thinkingLevel = draftThinkingLevel(
      deps.readDefaultThinkingLevel?.() ?? deps.defaultThinkingLevel,
    )
    const sessionId = await createChat(firstMessage, thinkingLevel)
    await withForegroundSend(sessionId, () => deliver(sessionId))
  } finally {
    releaseDraft()
  }
}
