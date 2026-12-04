import type { SessionSummary } from '@shared/types/session'
import { MessageSquare } from 'lucide-react'
import type { QueenWorkerAttention } from '../lib/worker-attention'
import type { SidebarSessionActions } from '../model'
import { SessionListItem } from './SessionListItem'
import { SidebarDraftRow } from './SidebarDraftRow'
import { SidebarSectionHead } from './SidebarSectionHead'

interface SidebarChatsSectionProps {
  readonly chats: readonly SessionSummary[]
  /** A new Chat is open and not yet sent. */
  readonly draftChat: boolean
  /** A status filter or search is narrowing the list. */
  readonly narrowed: boolean
  readonly activeSessionId: string | null
  /** The Chat whose Worker is open, kept highlighted as a project's Queen is (ADR 0051). */
  readonly activeHiveRootId: string | null
  readonly workerAttentionOf: (queenId: string) => QueenWorkerAttention
  readonly sessionActions: SidebarSessionActions
  readonly onNewChat: () => void
}

function chatHighlight(
  chat: SessionSummary,
  activeSessionId: string | null,
  activeHiveRootId: string | null,
) {
  if (String(chat.id) === activeSessionId) return 'active'
  return String(chat.id) === activeHiveRootId ? 'hive-home' : 'none'
}

/**
 * Chats, the Sessions that belong to no project, listed above Projects (ADR 0075). A Chat's
 * Workers share its Chat folder and are Chats too; like a project Queen's, they live in the Hive
 * panel, and the Chat's row reports the ones that need you.
 */
export function SidebarChatsSection({
  chats,
  draftChat,
  narrowed,
  activeSessionId,
  activeHiveRootId,
  workerAttentionOf,
  sessionActions,
  onNewChat,
}: SidebarChatsSectionProps) {
  const empty = chats.length === 0 && !draftChat
  return (
    <section aria-label="Chats" className="mb-2">
      <SidebarSectionHead label="Chats" count={chats.length} />
      {empty ? (
        <div className="flex items-center gap-2 px-6 py-1.5 text-xs text-text-muted">
          <MessageSquare className="size-3.5 shrink-0 text-text-muted/75" />
          {narrowed ? 'No chats match' : 'No chats yet'}
        </div>
      ) : (
        <ul className="space-y-0.5">
          {draftChat ? (
            <li>
              <SidebarDraftRow title="New chat" label="Draft chat" onSelect={onNewChat} />
            </li>
          ) : null}
          {chats.map((chat) => (
            <SessionListItem
              key={String(chat.id)}
              session={chat}
              highlight={chatHighlight(chat, activeSessionId, activeHiveRootId)}
              variant="project"
              actions={sessionActions}
              workerAttention={workerAttentionOf(String(chat.id))}
              showLineageParent={narrowed && chat.lineage?.role === 'worker'}
            />
          ))}
        </ul>
      )}
    </section>
  )
}
