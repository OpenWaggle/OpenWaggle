import { SessionId } from '@shared/types/brand'
import { ArrowDownAZ, Calendar, Check, Clock, GripVertical } from 'lucide-react'
import { cn } from '@/shared/lib/cn'
import { Button } from '@/shared/ui/Button'
import {
  PINNED_SHORTCUT_LIMIT,
  type PinnedSessionRow,
  type PinnedSortMode,
} from '../lib/pinned-sessions'
import type { QueenWorkerAttention } from '../lib/worker-attention'
import type { SidebarSessionActions } from '../model'
import { useSidebarViewStore } from '../state/sidebar-view-store'
import { SessionListItem, type SessionRowHighlight } from './SessionListItem'
import { SidebarScroller } from './SidebarScroller'
import { SidebarSectionHead } from './SidebarSectionHead'
import { SidebarDetailedRowsButton, SidebarSectionOptionsMenu } from './SidebarSectionOptions'

const PINNED_SESSION_DRAG_TYPE = 'application/x-openwaggle-pinned-session'

/**
 * Pinned sort options, with `Manual`, the user's dragged order, as the default. The Projects
 * sort splits into a field and an order (`SidebarProjectsOptionsMenu`); Pinned keeps one flat list.
 */
const PINNED_SORT_OPTIONS: {
  value: PinnedSortMode
  label: string
  icon: typeof Clock
}[] = [
  { value: 'manual', label: 'Manual', icon: GripVertical },
  { value: 'recent', label: 'Recent', icon: Clock },
  { value: 'oldest', label: 'Oldest', icon: Calendar },
  { value: 'name', label: 'Name (A->Z)', icon: ArrowDownAZ },
]

/** The Pinned sort and its menu state, grouped so the section stays a small surface. */
export interface PinnedSortControlState {
  readonly mode: PinnedSortMode
  readonly menuOpen: boolean
  readonly onSetMenuOpen: (open: boolean) => void
  readonly onSetMode: (mode: PinnedSortMode) => void
  /**
   * Whether the section can be reordered at all right now.
   *
   * False while a chip or the text filter is narrowing the list. Reordering is expressed as
   * "between these two rows", and with rows hidden the two rows on screen are not the two rows
   * in the list: moving a pin down past the only other visible pin would silently jump every
   * hidden pin above it. Positions are already computed over the unfiltered section for the same
   * reason, and a filtered view is not the real list.
   */
  readonly reorderable: boolean
}

interface SidebarPinnedSectionProps {
  readonly rows: readonly PinnedSessionRow[]
  /**
   * The open Session, and the Queen of the Hive the open Worker belongs to, for her secondary row
   * highlight.
   */
  readonly active: { readonly sessionId: string | null; readonly hiveRootId: string | null }
  /** The height the section shows before it scrolls, in rows and the px of one row. */
  readonly visible: { readonly rows: number; readonly rowPx: number }
  readonly sort: PinnedSortControlState
  readonly displayProjectName: (path: string) => string
  readonly sessionActions: SidebarSessionActions
  /** Per-Queen hidden-Worker attention, shown on Queen rows' second line (ADR 0051). */
  readonly workerAttentionOf: (queenId: string) => QueenWorkerAttention
  readonly onReorder: (sessionId: SessionId, targetIndex: number) => void
}

/** The Pinned heading's menu (ADR 0090, decision 21): the Pinned sort. A pick closes it. */
function PinnedOptionsMenu({ sort }: { readonly sort: PinnedSortControlState }) {
  const { mode: sortMode, menuOpen: sortMenuOpen, onSetMenuOpen, onSetMode } = sort
  return (
    <SidebarSectionOptionsMenu label="Pinned options" open={sortMenuOpen} onSetOpen={onSetMenuOpen}>
      {PINNED_SORT_OPTIONS.map((option) => (
        <Button
          variant="row"
          size="xs"
          radius="none"
          key={option.value}
          role="menuitemradio"
          aria-checked={sortMode === option.value}
          onClick={() => {
            onSetMode(option.value)
            onSetMenuOpen(false)
          }}
          className={cn('gap-2 px-3 text-xs', sortMode === option.value && 'text-accent')}
        >
          <option.icon className="size-3 shrink-0" />
          <span className="flex-1">{option.label}</span>
          {sortMode === option.value ? <Check className="size-3 shrink-0" /> : null}
        </Button>
      ))}
    </SidebarSectionOptionsMenu>
  )
}

/**
 * The Pinned section: every Pinned session, in the active Pinned sort, between Pages and the
 * two lists. Rendered only when something is pinned, so an unused feature costs no space. It shows
 * up to five rows and scrolls inside itself (ADR 0090), fewer in a short window.
 *
 * Reordering is drag-and-drop and only offered in Manual order — the derived sorts are
 * computed from session data, so dragging within them would have nothing to write.
 */
export function SidebarPinnedSection({
  rows,
  active,
  visible,
  sort,
  displayProjectName,
  sessionActions,
  workerAttentionOf,
  onReorder,
}: SidebarPinnedSectionProps) {
  const detailed = useSidebarViewStore((state) => state.detailedRows.pinned)
  if (rows.length === 0) return null

  const draggable = sort.mode === 'manual' && sort.reorderable
  /*
   * The project label only earns its width when the pinned rows span more than one
   * project. With every pin in the same project it is pure noise, and at a 272px sidebar
   * it costs ~46px that the session title needs.
   */
  const projectPaths = new Set(rows.map((row) => row.session.projectPath ?? ''))
  const showProjectLabel = projectPaths.size > 1

  return (
    <section aria-label="Pinned sessions" data-qa="sidebar-section-pinned" className="shrink-0">
      <SidebarSectionHead label="Pinned" count={rows.length}>
        <SidebarDetailedRowsButton section="pinned" />
        <PinnedOptionsMenu sort={sort} />
      </SidebarSectionHead>
      <SidebarScroller maxHeightPx={visible.rows * visible.rowPx}>
        <ul>
          {rows.map((row, renderIndex) => (
            <PinnedSessionListItem
              key={String(row.session.id)}
              row={row}
              place={{ index: renderIndex, count: rows.length, draggable, detailed }}
              highlight={pinnedRowHighlight({
                activeSessionId: active.sessionId,
                activeHiveRootId: active.hiveRootId,
                sessionId: String(row.session.id),
              })}
              projectLabel={
                showProjectLabel && row.session.projectPath
                  ? displayProjectName(row.session.projectPath)
                  : ''
              }
              sessionActions={sessionActions}
              workerAttention={workerAttentionOf(String(row.session.id))}
              onReorder={onReorder}
            />
          ))}
        </ul>
      </SidebarScroller>
    </section>
  )
}

/**
 * One Pinned row.
 *
 * Drag feedback is applied to the DOM node directly rather than through state, because
 * re-rendering the dragged row mid-gesture cancels the drag and does so silently. Only
 * the drop commits anything.
 */
/** How one Pinned row is emphasized: the open Session, its Queen's Hive home, or neither. */
function pinnedRowHighlight(input: {
  readonly activeSessionId: string | null
  readonly activeHiveRootId: string | null
  readonly sessionId: string
}) {
  if (input.activeSessionId === input.sessionId) return 'active' as const
  if (input.activeHiveRootId !== null && input.activeHiveRootId === input.sessionId) {
    return 'hive-home' as const
  }
  return 'none' as const
}

function PinnedSessionListItem({
  row,
  place,
  highlight,
  projectLabel,
  sessionActions,
  workerAttention,
  onReorder,
}: {
  readonly row: PinnedSessionRow
  /**
   * Where the row sits among the rendered rows, how many there are, whether it drags, and whether
   * Pinned draws its rows on two lines.
   */
  readonly place: {
    readonly index: number
    readonly count: number
    readonly draggable: boolean
    readonly detailed: boolean
  }
  readonly highlight: SessionRowHighlight
  readonly projectLabel: string
  readonly sessionActions: SidebarSessionActions
  /** How many of this Queen's hidden Workers need the user (ADR 0051). */
  readonly workerAttention: QueenWorkerAttention
  readonly onReorder: (sessionId: SessionId, targetIndex: number) => void
}) {
  const sessionId = SessionId(String(row.session.id))
  /*
   * Manual order only. In a sorted order the position is derived, so moving a row would either be
   * undone by the sort or silently switch the whole section to Manual.
   */
  const canMoveUp = place.draggable && place.index > 0
  const canMoveDown = place.draggable && place.index < place.count - 1

  return (
    <SessionListItem
      session={row.session}
      highlight={highlight}
      actions={sessionActions}
      isPinned
      detailed={place.detailed}
      workerAttention={workerAttention}
      pinnedRow={{
        projectLabel,
        // The row's position in the whole section, not its position among the rendered rows.
        shortcutIndex: row.position < PINNED_SHORTCUT_LIMIT ? row.position : null,
        draggable: place.draggable,
        onMoveUp: canMoveUp ? () => onReorder(sessionId, place.index - 1) : null,
        onMoveDown: canMoveDown ? () => onReorder(sessionId, place.index + 1) : null,
      }}
      rowProps={{
        draggable: place.draggable,
        'data-pinned-index': place.index,
        'data-pinned-session-id': String(row.session.id),
        onDragStart: (event) => {
          event.dataTransfer.effectAllowed = 'move'
          // A custom type, so dragging selected text (say, out of the rename field) is never read
          // as a row move: only a row drag carries it.
          event.dataTransfer.setData(PINNED_SESSION_DRAG_TYPE, String(row.session.id))
          event.currentTarget.setAttribute('data-dragging', 'true')
        },
        onDragEnd: (event) => {
          event.currentTarget.removeAttribute('data-dragging')
          event.currentTarget.removeAttribute('data-drop-target')
        },
        onDragOver: (event) => {
          if (!place.draggable) return
          event.preventDefault()
          event.currentTarget.setAttribute('data-drop-target', 'true')
        },
        onDragLeave: (event) => {
          event.currentTarget.removeAttribute('data-drop-target')
        },
        onDrop: (event) => {
          event.preventDefault()
          event.currentTarget.removeAttribute('data-drop-target')
          const draggedSessionId = event.dataTransfer.getData(PINNED_SESSION_DRAG_TYPE)
          if (!draggedSessionId || draggedSessionId === String(row.session.id)) return
          onReorder(SessionId(draggedSessionId), place.index)
        },
        className: cn(
          'transition-opacity',
          place.draggable && 'data-[dragging=true]:opacity-40',
          'data-[drop-target=true]:shadow-[inset_0_2px_0_var(--color-accent)]',
        ),
      }}
    />
  )
}
