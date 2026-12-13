import type { SessionSummary } from '@shared/types/session'
import { MessageSquare } from 'lucide-react'
import type { QueenWorkerAttention } from '../lib/worker-attention'
import type { SidebarSessionActions } from '../model'
import { SessionListItem } from './SessionListItem'
import { SidebarDraftRow } from './SidebarDraftRow'
import { SidebarSectionHead } from './SidebarSectionHead'

interface SidebarChatsActive {
  readonly sessionId: string | null
  readonly hiveRootId: string | null
}

interface SidebarChatsSectionProps {
  readonly chats: readonly SessionSummary[]
  /** Chats listed under Pinned instead of here. */
  readonly pinnedChatCount: number
  /** A new Chat is open and not yet sent. */
  readonly draftChat: boolean
  /** A status filter or search is narrowing the list. */
  readonly narrowed: boolean
  /** The open Session, and the Chat whose Worker is open, kept highlighted as a project's Queen is (ADR 0051). */
  readonly active: SidebarChatsActive
  readonly workerAttentionOf: (queenId: string) => QueenWorkerAttention
  readonly sessionActions: SidebarSessionActions
  readonly onNewChat: () => void
}

function chatHighlight(chat: SessionSummary, active: SidebarChatsActive) {
  if (String(chat.id) === active.sessionId) return 'active'
  return String(chat.id) === active.hiveRootId ? 'hive-home' : 'none'
}

/**
 * Why the section is empty. Every Chat pinned says so, as a project group does: "No chats yet"
 * right after pinning the last one would read as losing them.
 */
function emptyLabel(narrowed: boolean, pinnedChatCount: number) {
  if (narrowed) return 'No chats match'
  if (pinnedChatCount > 0) {
    return `${String(pinnedChatCount)} chat${pinnedChatCount === 1 ? '' : 's'} pinned above`
  }
  return 'No chats yet'
}

/**
 * Chats, the Sessions that belong to no project, listed above Projects (ADR 0076). A Chat's
 * Workers share its Chat folder and are Chats too; like a project Queen's, they live in the Hive
 * panel, and the Chat's row reports the ones that need you.
 */
export function SidebarChatsSection({
  chats,
  pinnedChatCount,
  draftChat,
  narrowed,
  active,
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
          {emptyLabel(narrowed, pinnedChatCount)}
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
              highlight={chatHighlight(chat, active)}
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
