import { isChatSession } from '@shared/domain/chat-session'
import { SessionId } from '@shared/types/brand'
import type { SessionSummary } from '@shared/types/session'
import { useId, useState } from 'react'
import { useSessionPrefetchIntent } from '@/features/chat/hooks'
import { useSessionTitleRename } from '@/features/session-title'
import { cn } from '@/shared/lib/cn'
import { useSessionRowDescription } from '../hooks/useSessionRowDescription'
import { useSessionRowStatus } from '../hooks/useSessionRowStatus'
import { directWorkerCount } from '../lib/session-lineage'
import { NO_QUEEN_WORKER_ATTENTION, type QueenWorkerAttention } from '../lib/worker-attention'
import type { SidebarSessionActions } from '../model'
import { SessionItemContextMenu } from './SessionItemContextMenu'
import {
  type SessionBranchDisclosure,
  SessionBranchDisclosureButton,
  SessionRowGlyph,
  SessionRowMenuTrigger,
} from './SessionRowParts'
import { SessionRowLines } from './SessionRowLines'
import { SessionRowPopOutButton } from './SessionRowPopOutButton'
import {
  SessionDragGripSlot,
  SessionPinButton,
  type SessionPinnedRowState,
} from './SessionRowPinControls'
import { SessionRowHoverActions } from './SessionRowSecondLine'

/**
 * Left inset per variant, from the prototype: 24px under a project heading, 10px for a Pinned
 * row that has no heading to sit under.
 */
const ITEM_VARIANT_CLASS = {
  project: 'pl-6 pr-2',
  root: 'pl-2.5 pr-2',
}

type SessionListItemVariant = 'project' | 'root'

/** How a sidebar row is emphasized (ADR 0051). */
export type SessionRowHighlight = 'active' | 'hive-home' | 'none'

const HIVE_HOME_ROW_CLASS = 'bg-bg-active ring-1 ring-accent/40 ring-inset'
const HIVE_HOME_TITLE = 'A Worker of this Queen’s Hive is open'

/**
 * The row element's presentation for a highlight: background and height classes, hover title and
 * QA hook. The open row keeps `aria-current`; the Hive home does not, because it is not the open
 * Session. A two-line row keeps the 44px minimum it always had.
 */
function sessionRowPresentation(
  highlight: SessionRowHighlight,
  rowDescription: string,
  detailed: boolean,
) {
  const heightClass = detailed ? 'min-h-11' : null
  if (highlight === 'hive-home') {
    return {
      className: cn(HIVE_HOME_ROW_CLASS, heightClass),
      title: rowDescription === '' ? HIVE_HOME_TITLE : `${rowDescription} — ${HIVE_HOME_TITLE}`,
      testId: 'sidebar-session-row-hive-home',
    }
  }
  return {
    className: cn(highlight === 'active' ? 'bg-bg-active' : 'hover:bg-bg-hover', heightClass),
    title: rowDescription,
    testId: 'sidebar-session-row',
  }
}

interface SessionListItemProps {
  readonly session: SessionSummary
  /**
   * How the row is highlighted: the open Session ('active'), the Queen whose Hive the open
   * Worker belongs to ('hive-home', a secondary highlight so the Hive's context stays visible
   * without being mistaken for the open row, ADR 0051), or neither.
   */
  readonly highlight?: SessionRowHighlight
  readonly variant?: SessionListItemVariant
  readonly actions: SidebarSessionActions
  readonly branchDisclosure?: SessionBranchDisclosure
  readonly isPinned?: boolean
  readonly pinnedRow?: SessionPinnedRowState
  /** How many of this Queen's hidden Workers need the user (ADR 0051); Queen rows only. */
  readonly workerAttention?: QueenWorkerAttention
  /** Name the Worker's parent on line two: which Pinned rows do, since Pinned lists a Worker without its Queen. */
  readonly showLineageParent?: boolean
  /** The section's "Detailed rows" is on: draw the second line (ADR 0091, decision 19). */
  readonly detailed?: boolean
  /**
   * Extra props for the row element itself, so a caller can make the row a drag source
   * without wrapping it in another element. A wrapper would be invalid inside the list and
   * would put the drag handlers on a non-semantic node. `data-*` keys are allowed so a drag
   * source can expose its position for tests and QA selectors.
   */
  readonly rowProps?: React.LiHTMLAttributes<HTMLLIElement> & Record<`data-${string}`, unknown>
}

/**
 * The Hive metadata a row's second line carries (ADR 0051).
 *
 * A Pinned Worker row names its parent, so a Worker listed without its Queen is never mistaken
 * for an ordinary session.
 */
function resolveHiveRowMeta(input: {
  readonly session: SessionSummary
  readonly isPinnedRow: boolean
  readonly workerAttention: QueenWorkerAttention
  readonly showLineageParent: boolean
}) {
  return {
    workerAttention: input.workerAttention,
    showParent:
      input.showLineageParent || (input.isPinnedRow && input.session.lineage?.role === 'worker'),
  }
}

/** What a Pinned row adds to the second line, defaulted for rows inside a project group. */
function resolvePinnedMeta(pinnedRow: SessionPinnedRowState | undefined) {
  if (pinnedRow === undefined) {
    return {
      isPinnedRow: false,
      projectLabel: '',
      shortcutIndex: null,
      draggable: false,
      onMoveUp: null,
      onMoveDown: null,
    }
  }
  return {
    isPinnedRow: true,
    projectLabel: pinnedRow.projectLabel,
    shortcutIndex: pinnedRow.shortcutIndex,
    draggable: pinnedRow.draggable,
    onMoveUp: pinnedRow.onMoveUp,
    onMoveDown: pinnedRow.onMoveDown,
  }
}

function useRowContextMenu() {
  const [menuOpen, setMenuOpen] = useState(false)
  const [menuPos, setMenuPos] = useState({ x: 0, y: 0 })

  return {
    menuOpen,
    menuPos,
    close: () => setMenuOpen(false),
    openAtPointer: (event: React.MouseEvent) => {
      event.preventDefault()
      setMenuPos({ x: event.clientX, y: event.clientY })
      setMenuOpen(true)
    },
    openUnderButton: (event: React.MouseEvent<HTMLButtonElement>) => {
      event.stopPropagation()
      const rect = event.currentTarget.getBoundingClientRect()
      setMenuPos({ x: rect.left, y: rect.bottom })
      setMenuOpen(true)
    },
  }
}

function sessionRowMenuState(session: SessionSummary, isPinned: boolean) {
  const chat = isChatSession(session)
  return {
    isPinned,
    directWorkerCount: directWorkerCount(session),
    chat,
    title: session.title,
    // A Chat's Worker shares its folder and stays there; only the Chat itself moves (ADR 0076).
    ...(chat && session.lineage?.role !== 'worker'
      ? { movableChat: { title: session.title } }
      : {}),
  }
}

/**
 * A session row: status glyph, then the title line, and the detail line when its section's
 * "Detailed rows" is on (ADR 0091, decisions 13 and 19).
 *
 * One line by default: the glyph, the title, a Queen's Worker count and the time. What the second
 * line says is then the title control's accessible description, so a screen reader loses nothing.
 * Two lines give the title the line to itself, with state, phase, branch and provenance below it.
 */
export function SessionListItem({
  session,
  highlight = 'none',
  variant = 'root',
  actions,
  branchDisclosure,
  isPinned = false,
  pinnedRow,
  workerAttention = NO_QUEEN_WORKER_ATTENTION,
  showLineageParent = false,
  detailed = false,
  rowProps,
}: SessionListItemProps) {
  const descriptionId = useId()
  const sessionId = SessionId(String(session.id))
  const status = useSessionRowStatus(sessionId, session)
  const menu = useRowContextMenu()
  const rename = useSessionTitleRename(sessionId, session.title)
  // Resting on or focusing the row reads the Session ahead, so its first open paints at once.
  const prefetch = useSessionPrefetchIntent({ sessionId, projectPath: session.projectPath })
  const pinned = resolvePinnedMeta(pinnedRow)
  const hiveMeta = resolveHiveRowMeta({
    session,
    isPinnedRow: pinned.isPinnedRow,
    workerAttention,
    showLineageParent,
  })
  const rowDescription = useSessionRowDescription({
    session,
    projectLabel: pinned.projectLabel,
    status,
    lineTwo: detailed ? null : { workerAttention },
  })

  // A type annotation rather than an assertion: React's CSSProperties does not model custom
  // properties, and the row sets one so its glyph, label and border read the same value.
  const rowStyle: React.CSSProperties & { '--row-color': string } = {
    '--row-color': status.rowColorVar,
  }
  const presentation = sessionRowPresentation(highlight, rowDescription ?? '', detailed)
  const isActive = highlight === 'active'

  return (
    <li
      aria-current={isActive ? 'true' : undefined}
      /*
       * The row carries the hover description for everything inside it. The stretched click target
       * is hit-tested as part of the title control, so a title on an inner span is unreachable;
       * a title here is found by walking ancestors.
       */
      title={presentation.title}
      data-qa={presentation.testId}
      {...rowProps}
      // Selecting or dragging text inside the rename field must not start a pinned-row drag.
      {...(rename.isEditing ? { draggable: false } : {})}
      data-session-id={sessionId}
      style={rowStyle}
      className={cn(
        'group relative flex w-full items-start gap-2 py-1.5',
        ITEM_VARIANT_CLASS[variant],
        presentation.className,
        // A row needing a human carries a leading border, so attention is never colour alone.
        status.isAttention ? 'shadow-[inset_2px_0_0_var(--row-color)]' : null,
        rowProps?.className,
      )}
      onContextMenu={menu.openAtPointer}
      onPointerEnter={prefetch.onPointerEnter}
      onPointerLeave={prefetch.onPointerLeave}
      onFocus={prefetch.onFocus}
      onBlur={prefetch.onBlur}
    >
      <SessionBranchDisclosureButton disclosure={branchDisclosure} />
      {pinned.isPinnedRow ? (
        <SessionDragGripSlot draggable={pinned.draggable} detailed={detailed} />
      ) : null}
      <SessionRowGlyph
        StatusIcon={status.StatusIcon}
        animateClass={status.animateClass}
        hasInterruptedRun={status.hasInterruptedRun}
      />

      <SessionRowLines
        detailed={detailed}
        session={session}
        status={status}
        isActive={isActive}
        rename={rename}
        onSelect={() => actions.select(sessionId)}
        lineTwo={{
          projectLabel: pinned.projectLabel,
          shortcutIndex: pinned.shortcutIndex,
          workerAttention: hiveMeta.workerAttention,
          showLineageParent: hiveMeta.showParent,
        }}
        description={{ id: descriptionId, text: rowDescription }}
      />

      {/* The rename field spans the title line; its actions would sit under its text. */}
      {rename.isEditing ? null : (
        <SessionRowHoverActions onActiveBackground={highlight !== 'none'} menuOpen={menu.menuOpen}>
          <SessionPinButton
            isPinned={isPinned}
            session={session}
            onClick={(event) => {
              event.stopPropagation()
              actions.togglePin(sessionId)
            }}
          />
          <SessionRowPopOutButton session={session} actions={actions} />
          <SessionRowMenuTrigger session={session} onClick={menu.openUnderButton} />
        </SessionRowHoverActions>
      )}

      <SessionItemContextMenu
        open={menu.menuOpen}
        position={menu.menuPos}
        sessionId={sessionId}
        state={sessionRowMenuState(session, isPinned)}
        actions={actions}
        commands={{ rename: rename.start, moveUp: pinned.onMoveUp, moveDown: pinned.onMoveDown }}
        onClose={menu.close}
      />
    </li>
  )
}
