import type { ParallelWaggleGroupSummary } from '@shared/types/parallel-waggle'
import type { SessionSummary } from '@shared/types/session'
import { useId } from 'react'
import { cn } from '@/shared/lib/cn'
import { Button } from '@/shared/ui/Button'
import type { QueenWorkerAttention } from '../lib/worker-attention'
import type { SidebarSessionActions } from '../model'
import { useSidebarViewStore } from '../state/sidebar-view-store'
import { SessionListItem } from './SessionListItem'
import { SidebarDraftRow } from './SidebarDraftRow'
import { SidebarParallelWaggleGroup } from './SidebarParallelWaggleGroup'
import { SidebarScroller } from './SidebarScroller'
import { SidebarSectionHead } from './SidebarSectionHead'
import { SidebarChatsHeadActions } from './SidebarSectionOptions'

interface SidebarChatsActive {
  readonly sessionId: string | null
  readonly hiveRootId: string | null
}

interface SidebarChatsSectionProps {
  readonly chats: readonly SessionSummary[]
  /** Parallel Waggle groups of Chats (ADR 0100): one row each, above the Chats. */
  readonly parallelWaggleGroups: readonly ParallelWaggleGroupSummary[]
  /** A new Chat is open and not yet sent, and what its row opens. */
  readonly draftChat: {
    readonly open: boolean
    /** False while a Sidebar page is open over the draft. */
    readonly current: boolean
    readonly onSelect: () => void
  }
  /** The open Session, and the Chat whose Worker is open, kept highlighted as a project's Queen is (ADR 0051). */
  readonly active: SidebarChatsActive
  readonly workerAttentionOf: (queenId: string) => QueenWorkerAttention
  readonly sessionActions: SidebarSessionActions
  /**
   * How tall the list grows before it scrolls, and the next catalog page near its end. `loadMore`
   * is set while Projects is folded and the catalog has more: its "Load more sessions" row is then
   * out of reach, and a list that fits never scrolls, so Chats gets the row (one Chat row tall).
   */
  readonly scroll: {
    readonly maxHeightPx: number
    readonly onNearEnd: () => void
    readonly loadMore: (() => void) | null
  }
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
 * Its own section (ADR 0093): as tall as its rows up to the height the person dragged it to, then
 * it scrolls, or to the spare height while Projects is folded. With nothing to list it shows only
 * its heading, unless it holds the "Load more sessions" row of a folded Projects; the heading's
 * controls stay: "Detailed rows", "New chat" and the menu with the Section order item. The heading folds the section to itself and back, and keeps its count; only the person
 * unfolds it, by the heading or by its "New chat" (decision 24).
 */
export function SidebarChatsSection({
  chats,
  parallelWaggleGroups,
  draftChat,
  active,
  workerAttentionOf,
  sessionActions,
  scroll,
}: SidebarChatsSectionProps) {
  const detailed = useSidebarViewStore((state) => state.detailedRows.chats)
  const folded = useSidebarViewStore((state) => state.chatsFolded)
  const setFolded = useSidebarViewStore((state) => state.setChatsFolded)
  const listId = useId()
  const listShown =
    !folded &&
    (chats.length > 0 ||
      parallelWaggleGroups.length > 0 ||
      draftChat.open ||
      scroll.loadMore !== null)
  return (
    <section aria-label="Chats" data-qa="sidebar-section-chats" className="shrink-0">
      <SidebarSectionHead
        label="Chats"
        count={chats.length + parallelWaggleGroups.length}
        fold={{ folded, onToggle: () => setFolded(!folded), controls: listShown ? listId : null }}
      >
        {/*
          "New chat" opens the same draft as the New chat action row and the draft's row. From
          this heading it also unfolds Chats, so the draft's row shows (decision 24).
        */}
        <SidebarChatsHeadActions
          onNewChat={() => {
            setFolded(false)
            draftChat.onSelect()
          }}
        />
      </SidebarSectionHead>
      {listShown ? (
        <SidebarScroller maxHeightPx={scroll.maxHeightPx} onNearEnd={scroll.onNearEnd}>
          <ul id={listId} className="space-y-0.5">
            {draftChat.open ? (
              <li>
                <SidebarDraftRow
                  title="New chat"
                  label="Draft chat"
                  detailed={detailed}
                  current={draftChat.current}
                  onSelect={draftChat.onSelect}
                />
              </li>
            ) : null}
            {parallelWaggleGroups.map((group) => (
              <SidebarParallelWaggleGroup
                key={group.id}
                group={group}
                activeSessionId={active.sessionId}
                onSelectSession={sessionActions.select}
              />
            ))}
            {chats.map((chat) => (
              <SessionListItem
                key={String(chat.id)}
                session={chat}
                highlight={chatHighlight(chat, active)}
                variant="project"
                actions={sessionActions}
                detailed={detailed}
                workerAttention={workerAttentionOf(String(chat.id))}
              />
            ))}
            {scroll.loadMore === null ? null : (
              <ChatsLoadMoreRow loadMore={scroll.loadMore} detailed={detailed} />
            )}
          </ul>
        </SidebarScroller>
      ) : null}
    </section>
  )
}

/**
 * "Load more sessions" as the last Chats row, as tall as a Chat row with the list's 2px gap under
 * it (`sidebarChatRowPx`): 30px one-line, 48px with "Detailed rows", since the layout counts it as
 * one row.
 */
function ChatsLoadMoreRow({
  loadMore,
  detailed,
}: {
  readonly loadMore: () => void
  readonly detailed: boolean
}) {
  return (
    <li className="px-2">
      <Button
        type="button"
        variant="unstyled"
        onClick={() => loadMore()}
        className={cn(
          'w-full rounded-md px-2 text-left text-xs font-medium text-accent hover:bg-bg-hover',
          detailed ? 'h-12' : 'h-7.5',
        )}
      >
        Load more sessions
      </Button>
    </li>
  )
}
