import type { SessionSummary } from '@shared/types/session'
import type { QueenWorkerAttention } from '../lib/worker-attention'
import type { SidebarSessionActions } from '../model'
import { SessionListItem } from './SessionListItem'
import { SidebarDraftRow } from './SidebarDraftRow'
import { SidebarScroller } from './SidebarScroller'
import { SidebarSectionHead } from './SidebarSectionHead'

interface SidebarChatsActive {
  readonly sessionId: string | null
  readonly hiveRootId: string | null
}

interface SidebarChatsSectionProps {
  readonly chats: readonly SessionSummary[]
  /** A new Chat is open and not yet sent, and what its row opens. */
  readonly draftChat: { readonly open: boolean; readonly onSelect: () => void }
  /** A status filter or search is narrowing the list. */
  readonly narrowed: boolean
  /** The open Session, and the Chat whose Worker is open, kept highlighted as a project's Queen is (ADR 0051). */
  readonly active: SidebarChatsActive
  readonly workerAttentionOf: (queenId: string) => QueenWorkerAttention
  readonly sessionActions: SidebarSessionActions
  /** How tall the list grows before it scrolls, and the next catalog page near its end. */
  readonly scroll: { readonly maxHeightPx: number; readonly onNearEnd: () => void }
}

function chatHighlight(chat: SessionSummary, active: SidebarChatsActive) {
  if (String(chat.id) === active.sessionId) return 'active'
  return String(chat.id) === active.hiveRootId ? 'hive-home' : 'none'
}

/**
 * Chats, the Sessions that belong to no project (ADR 0076). A Chat's Workers share its Chat
 * folder and are Chats too; like a project Queen's, they live in the Hive panel, and the Chat's
 * row reports the ones that need you.
 *
 * Its own section (ADR 0090): as tall as its rows up to the height the person dragged it to, then
 * it scrolls. With nothing to list it shows only its heading.
 */
export function SidebarChatsSection({
  chats,
  draftChat,
  narrowed,
  active,
  workerAttentionOf,
  sessionActions,
  scroll,
}: SidebarChatsSectionProps) {
  const empty = chats.length === 0 && !draftChat.open
  return (
    <section aria-label="Chats" data-qa="sidebar-section-chats" className="shrink-0">
      <SidebarSectionHead label="Chats" count={chats.length} />
      {empty ? null : (
        <SidebarScroller maxHeightPx={scroll.maxHeightPx} onNearEnd={scroll.onNearEnd}>
          <ul className="space-y-0.5">
            {draftChat.open ? (
              <li>
                <SidebarDraftRow
                  title="New chat"
                  label="Draft chat"
                  onSelect={draftChat.onSelect}
                />
              </li>
            ) : null}
            {chats.map((chat) => (
              <SessionListItem
                key={String(chat.id)}
                session={chat}
                highlight={chatHighlight(chat, active)}
                variant="project"
                actions={sessionActions}
                workerAttention={workerAttentionOf(String(chat.id))}
                showLineageParent={narrowed && chat.lineage?.role === 'worker'}
              />
            ))}
          </ul>
        </SidebarScroller>
      )}
    </section>
  )
}
