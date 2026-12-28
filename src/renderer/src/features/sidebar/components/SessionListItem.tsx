import { SessionId } from '@shared/types/brand'
import type { SessionSummary } from '@shared/types/session'
import { useId, useState } from 'react'
import { useSessionPrefetchIntent } from '@/features/chat/hooks'
import { useSessionNotificationMute } from '@/features/desktop-notifications'
import { useIsSessionPoppedOut } from '@/features/session-pop-out'
import { useSessionTitleRename } from '@/features/session-title'
import { useRunningTerminalCount } from '@/features/terminal'
import { cn } from '@/shared/lib/cn'
import type { SidebarRowDensity } from '../constants/sidebar-layout'
import { useSessionGitIndicator, useSessionWorktreeDiff } from '../hooks/useSessionGitIndicators'
import { useSessionRowDescription } from '../hooks/useSessionRowDescription'
import { useSessionRowStatus } from '../hooks/useSessionRowStatus'
import { PINNED_SHORTCUT_LIMIT } from '../lib/pinned-sessions'
import { sessionRowMenuState } from '../lib/session-row-menu-state'
import { NO_QUEEN_WORKER_ATTENTION, type QueenWorkerAttention } from '../lib/worker-attention'
import type { SidebarSessionActions } from '../model'
import { useSidebarChangeRequestStore } from '../state/sidebar-change-request-store'
import { useSidebarViewStore } from '../state/sidebar-view-store'
import { SessionItemContextMenu } from './SessionItemContextMenu'
import { resolvePinnedMeta, resolveSessionRowPresentation } from './session-row-presentation'
import { SessionListItemHoverBar } from './SessionRowHoverActions'
import { SessionRowLines } from './SessionRowLines'
import {
  type SessionBranchDisclosure,
  SessionBranchDisclosureButton,
  SessionRowGlyph,
} from './SessionRowParts'
import { SessionDragGripSlot, type SessionPinnedRowState } from './SessionRowPinControls'

type SessionListItemVariant = 'project' | 'root'

/** How a sidebar row is emphasized (ADR 0051). */
export type SessionRowHighlight = 'active' | 'hive-home' | 'none'

interface SessionListItemProps {
  readonly session: SessionSummary
  readonly highlight?: SessionRowHighlight
  readonly variant?: SessionListItemVariant
  readonly actions: SidebarSessionActions
  readonly branchDisclosure?: SessionBranchDisclosure
  readonly isPinned?: boolean
  readonly pinnedRow?: SessionPinnedRowState
  readonly workerAttention?: QueenWorkerAttention
  readonly showLineageParent?: boolean
  readonly density?: SidebarRowDensity
  readonly detailed?: boolean
  readonly rowProps?: React.LiHTMLAttributes<HTMLLIElement> & Record<`data-${string}`, unknown>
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

function hasFoldBlockingSessionMeta(session: SessionSummary, projectLabel: string) {
  const hasQueenWorkers = session.lineage?.role === 'queen' && session.lineage.directWorkerCount > 0
  return hasQueenWorkers || projectLabel !== '' || session.followUpEditHeldAt !== undefined
}

function useIsFoldedQuietIdle(input: {
  readonly session: SessionSummary
  readonly isIdle: boolean
  readonly isActive: boolean
  readonly density: SidebarRowDensity
  readonly projectLabel: string
  readonly hasPinnedShortcut: boolean
  readonly showWorkerParent: boolean
}) {
  const autoFold = useSidebarViewStore((state) => state.rowDisplayPrefs.autoFoldQuietIdle)
  const isPoppedOut = useIsSessionPoppedOut(input.session.id)
  const { muted } = useSessionNotificationMute(String(input.session.id))
  const gitIndicator = useSessionGitIndicator(input.session)
  const worktreeDiff = useSessionWorktreeDiff(input.session)
  const terminalCount = useRunningTerminalCount(String(input.session.id))
  const hasChangeRequest = useSidebarChangeRequestStore(
    (state) => state.rows.has(input.session.id) || state.linked?.has(input.session.id) === true,
  )
  const keepExpanded =
    input.density === 'oneline' ||
    !autoFold ||
    !input.isIdle ||
    input.isActive ||
    isPoppedOut ||
    muted ||
    input.hasPinnedShortcut ||
    input.showWorkerParent
  if (keepExpanded) return false
  return (
    !hasChangeRequest &&
    gitIndicator.label === '' &&
    worktreeDiff === null &&
    terminalCount === 0 &&
    !hasFoldBlockingSessionMeta(input.session, input.projectLabel)
  )
}

function useSessionListItemViewModel(input: {
  readonly session: SessionSummary
  readonly sessionId: SessionId
  readonly highlight: SessionRowHighlight
  readonly pinnedRow: SessionPinnedRowState | undefined
  readonly workerAttention: QueenWorkerAttention
  readonly showLineageParent: boolean
  readonly explicitDensity: SidebarRowDensity | undefined
  readonly detailed: boolean
}) {
  const density: SidebarRowDensity = input.explicitDensity ?? (input.detailed ? 'card' : 'oneline')
  const showTint = useSidebarViewStore((state) => state.rowDisplayPrefs.showTint)
  const status = useSessionRowStatus(input.sessionId, input.session)
  const pinned = resolvePinnedMeta(input.pinnedRow)
  const isActive = input.highlight === 'active'
  const lineage = input.session.lineage
  const showWorkerParent =
    input.showLineageParent || (pinned.isPinnedRow && lineage?.role === 'worker')
  const hasPinnedShortcut =
    pinned.shortcutIndex !== null && pinned.shortcutIndex < PINNED_SHORTCUT_LIMIT
  const foldedIdle = useIsFoldedQuietIdle({
    session: input.session,
    isIdle: status.state === 'idle',
    isActive,
    density,
    projectLabel: pinned.projectLabel,
    hasPinnedShortcut,
    showWorkerParent,
  })
  const isOneLine = density === 'oneline' || foldedIdle
  const rowDescription = useSessionRowDescription({
    session: input.session,
    projectLabel: pinned.projectLabel,
    status,
    lineTwo: isOneLine ? { workerAttention: input.workerAttention } : null,
  })
  const presentation = resolveSessionRowPresentation({
    highlight: input.highlight,
    rowDescription: rowDescription ?? '',
    density,
    foldedIdle,
    isAttention: status.isAttention,
    showTint,
  })
  return {
    density,
    showTint,
    status,
    pinned,
    isActive,
    foldedIdle,
    isOneLine,
    rowDescription,
    presentation,
    isQueenWithWorkers: lineage?.role === 'queen' && lineage.directWorkerCount > 0,
    showWorkerParent,
    showShimmer: status.isInFlight && showTint && !isOneLine,
  }
}

/**
 * Flush three-density Session row (`oneline`, `compact`, `card`) following the Signal vs. Motion
 * colour grammar (ADR 0021 & ADR 0093, 2026-12-27 amendments).
 */
export function SessionListItem({
  session,
  highlight = 'none',
  actions,
  branchDisclosure,
  isPinned = false,
  pinnedRow,
  workerAttention = NO_QUEEN_WORKER_ATTENTION,
  showLineageParent = false,
  density: explicitDensity,
  detailed = false,
  rowProps,
}: SessionListItemProps) {
  const descriptionId = useId()
  const sessionId = SessionId(String(session.id))
  const menu = useRowContextMenu()
  const rename = useSessionTitleRename(sessionId, session.title)
  const prefetch = useSessionPrefetchIntent({ sessionId, projectPath: session.projectPath })
  const [workersExpanded, setWorkersExpanded] = useState(false)

  const vm = useSessionListItemViewModel({
    session,
    sessionId,
    highlight,
    pinnedRow,
    workerAttention,
    showLineageParent,
    explicitDensity,
    detailed,
  })
  const rowStyle: React.CSSProperties & { '--row-color': string } = {
    '--row-color': vm.status.rowColorVar,
  }

  return (
    <li
      aria-current={vm.isActive ? 'true' : undefined}
      title={vm.presentation.title}
      data-qa={vm.presentation.testId}
      data-density={vm.foldedIdle ? 'folded' : vm.density}
      {...rowProps}
      {...(rename.isEditing ? { draggable: false } : {})}
      data-session-id={sessionId}
      data-focus-kind="session"
      style={rowStyle}
      className={cn(
        'group relative flex items-start gap-1.5 overflow-hidden transition-colors',
        vm.presentation.className,
        rowProps?.className,
      )}
      onContextMenu={menu.openAtPointer}
      onPointerEnter={prefetch.onPointerEnter}
      onPointerLeave={prefetch.onPointerLeave}
      onFocus={prefetch.onFocus}
      onBlur={prefetch.onBlur}
    >
      <SessionBranchDisclosureButton disclosure={branchDisclosure} />
      {vm.pinned.isPinnedRow ? <SessionDragGripSlot draggable={vm.pinned.draggable} /> : null}
      {vm.isOneLine ? (
        <SessionRowGlyph
          StatusIcon={vm.status.StatusIcon}
          animateClass={vm.status.animateClass}
          hasInterruptedRun={vm.status.hasInterruptedRun}
        />
      ) : null}

      <SessionRowLines
        session={session}
        status={vm.status}
        layout={{ density: vm.density, foldedIdle: vm.foldedIdle, isActive: vm.isActive }}
        rename={rename}
        onSelectSession={actions.select}
        meta={{
          projectLabel: vm.pinned.projectLabel,
          shortcutIndex: vm.pinned.shortcutIndex,
          workerAttention,
          showLineageParent: vm.showWorkerParent,
          descriptionId,
          descriptionText: vm.rowDescription,
        }}
        workers={{
          expanded: workersExpanded,
          onToggle: vm.isQueenWithWorkers ? () => setWorkersExpanded((prev) => !prev) : null,
        }}
      />

      {vm.showShimmer ? <span aria-hidden="true" className="sidebar-card-shimmer" /> : null}

      {rename.isEditing ? null : (
        <SessionListItemHoverBar
          session={session}
          sessionId={sessionId}
          status={vm.status}
          workerAttention={workerAttention}
          actions={actions}
          controls={{
            isPinned,
            onActiveBackground: highlight !== 'none',
            menuOpen: menu.menuOpen,
            onOpenMenu: menu.openUnderButton,
          }}
        />
      )}

      <SessionItemContextMenu
        open={menu.menuOpen}
        position={menu.menuPos}
        sessionId={sessionId}
        state={sessionRowMenuState(session, isPinned)}
        actions={actions}
        commands={{
          rename: rename.start,
          moveUp: vm.pinned.onMoveUp,
          moveDown: vm.pinned.onMoveDown,
        }}
        onClose={menu.close}
      />
    </li>
  )
}
