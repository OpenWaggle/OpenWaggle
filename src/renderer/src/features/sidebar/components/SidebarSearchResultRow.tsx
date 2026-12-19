import { isChatSession } from '@shared/domain/chat-session'
import { SessionId } from '@shared/types/brand'
import type { SessionSummary } from '@shared/types/session'
import { useState } from 'react'
import { useSessionPrefetchIntent } from '@/features/chat/hooks'
import { SessionTitleInput, useSessionTitleRename } from '@/features/session-title'
import { cn } from '@/shared/lib/cn'
import { formatCompactRelativeTime } from '@/shared/lib/format'
import { Button } from '@/shared/ui/Button'
import { useSessionRowStatus } from '../hooks/useSessionRowStatus'
import { directWorkerCount } from '../lib/session-lineage'
import type { SidebarSessionActions } from '../model'
import { usePinnedSessionsStore } from '../state/pinned-sessions-store'
import { SessionItemContextMenu } from './SessionItemContextMenu'
import { SessionRowGlyph } from './SessionRowParts'

interface SidebarSearchResultRowProps {
  readonly session: SessionSummary
  /** The option's DOM id, which the Search field names in `aria-activedescendant`. */
  readonly optionId: string
  readonly highlighted: boolean
  /** The open Session, which keeps `aria-current` as its row in the sections does. */
  readonly current: boolean
  /** The project's display name, or "Chat" for a Session with no project (ADR 0076). */
  readonly placeLabel: string
  readonly actions: SidebarSessionActions
  readonly onHighlight: () => void
}

/** What the row's menu needs to know, as a row in the sections tells it. */
function searchRowMenuState(session: SessionSummary, isPinned: boolean) {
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

/** A Worker names its parent, so it is never mistaken for an ordinary Session (ADR 0051). */
function workerParentTitle(session: SessionSummary) {
  if (session.lineage?.role !== 'worker') return null
  return session.lineage.parentTitle ?? null
}

/**
 * One row of the search list (ADR 0091, decision 11), one line: the state icon, the title, the
 * project or "Chat", and the time.
 *
 * It is an `option` of the list, not a focus stop. A press keeps focus in the Search field, so the
 * person can go on typing, and the arrows reach the row from the field. A right-click opens the
 * same menu a row in the sections has.
 */
export function SidebarSearchResultRow({
  session,
  optionId,
  highlighted,
  current,
  placeLabel,
  actions,
  onHighlight,
}: SidebarSearchResultRowProps) {
  const sessionId = SessionId(String(session.id))
  const status = useSessionRowStatus(sessionId, session)
  const rename = useSessionTitleRename(sessionId, session.title)
  const { isEditing, returnFocusRef, start: startRename } = rename
  const prefetch = useSessionPrefetchIntent({ sessionId, projectPath: session.projectPath })
  const isPinned = usePinnedSessionsStore((state) =>
    state.pins.some((pin) => String(pin.sessionId) === String(session.id)),
  )
  const [menuPosition, setMenuPosition] = useState<{ x: number; y: number } | null>(null)
  const parentTitle = workerParentTitle(session)
  const place = parentTitle === null ? placeLabel : `Spawned by ${parentTitle} · ${placeLabel}`
  // The glyph reads its colour from the row, as in the sections.
  const rowStyle: React.CSSProperties & { '--row-color': string } = {
    '--row-color': status.rowColorVar,
  }

  return (
    <>
      {isEditing ? (
        // Still the option the field names, so `aria-activedescendant` keeps pointing at a row.
        <div
          id={optionId}
          role="option"
          aria-selected={highlighted}
          tabIndex={-1}
          className="flex h-7 items-center px-2.5"
        >
          <SessionTitleInput rename={rename} className="font-medium text-sm leading-normal" />
        </div>
      ) : (
        <Button
          ref={returnFocusRef}
          variant="unstyled"
          type="button"
          id={optionId}
          role="option"
          tabIndex={-1}
          aria-selected={highlighted}
          aria-current={current ? 'true' : undefined}
          title={`${session.title} — ${place}`}
          data-qa="sidebar-search-result"
          data-session-id={sessionId}
          data-highlighted={highlighted}
          style={rowStyle}
          onMouseDown={(event) => event.preventDefault()}
          onMouseEnter={onHighlight}
          onPointerEnter={prefetch.onPointerEnter}
          onPointerLeave={prefetch.onPointerLeave}
          onClick={() => actions.select(sessionId)}
          onContextMenu={(event) => {
            event.preventDefault()
            setMenuPosition({ x: event.clientX, y: event.clientY })
          }}
          className={cn(
            'flex h-7 w-full items-center gap-2 rounded-md px-2.5 text-left',
            current ? 'bg-bg-active' : highlighted ? 'bg-bg-hover' : 'hover:bg-bg-hover',
            // A row needing a human carries a leading border, so attention is never colour alone.
            status.isAttention ? 'shadow-[inset_2px_0_0_var(--row-color)]' : null,
          )}
        >
          <SessionRowGlyph
            StatusIcon={status.StatusIcon}
            animateClass={status.animateClass}
            hasInterruptedRun={status.hasInterruptedRun}
          />
          <span
            data-qa="sidebar-search-result-title"
            className={cn(
              'min-w-0 flex-1 truncate font-medium text-sm leading-normal',
              current ? 'text-text-primary' : 'text-text-secondary',
            )}
          >
            {session.title}
          </span>
          <span
            data-qa="sidebar-search-result-place"
            // The title gives way first: a row that cannot name its project says nothing the
            // list needs, so the place keeps its width up to two fifths of the row.
            className="max-w-2/5 flex-none truncate text-xs text-text-tertiary"
          >
            {place}
          </span>
          <span className="flex-none text-xs text-text-tertiary tabular-nums">
            {formatCompactRelativeTime(session.updatedAt)}
          </span>
        </Button>
      )}
      <SessionItemContextMenu
        open={menuPosition !== null}
        position={menuPosition ?? { x: 0, y: 0 }}
        sessionId={sessionId}
        state={searchRowMenuState(session, isPinned)}
        actions={actions}
        commands={{ rename: startRename }}
        onClose={() => setMenuPosition(null)}
      />
    </>
  )
}
