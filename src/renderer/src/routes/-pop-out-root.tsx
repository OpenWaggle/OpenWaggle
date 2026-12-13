import type { SessionId } from '@shared/types/brand'
import { createPopOutRouteGuard, startPopOutDrafts } from '@/features/session-pop-out/lib'
import { PopOutChatView } from './-pop-out-chat-view'

/**
 * A Session pop-out's page (`docs/specs/session-pop-out.md`): its route guard and its chat, which
 * `-pop-out-boot.ts` puts in the pop-out's shell. The Session's drafts are filed before the chat
 * first renders, so its composer opens with them.
 */
export async function startPopOutPage(sessionId: SessionId) {
  await startPopOutDrafts(sessionId)
  return {
    guard: createPopOutRouteGuard(sessionId),
    chat: <PopOutChatView sessionId={sessionId} />,
  }
}
