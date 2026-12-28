import type { ReactNode } from 'react'
import { cn } from '@/shared/lib/cn'
import { useTranscriptCommitLayout } from '../hooks/useTranscriptCommitLayout'
import { useTranscriptEdgeLoading } from '../hooks/useTranscriptEdgeLoading'
import { useTranscriptRemoteHistory } from '../hooks/useTranscriptRemoteHistory'
import { useTranscriptViewport } from '../hooks/useTranscriptViewport'
import { useTranscriptWindowRange } from '../hooks/useTranscriptWindowRange'
import { useTurnSettlePresentation } from '../hooks/useTurnSettlePresentation'
import { pendingSentRowKey } from '../lib/optimistic-user-message'
import type { TranscriptRemoteHistory } from '../lib/transcript-remote-history'
import { chatRowKeys } from '../lib/transcript-row-keys'
import { resolveTranscriptRowKey, visibleMessageNodeIds } from '../lib/transcript-rows'
import type { TranscriptViewportSession } from '../lib/transcript-viewport-session'
import type { ChatRow } from '../lib/types-chat-row'
import type { PendingSend } from '../model'
import type { ChatRowRenderContext } from './ChatRowRenderContext'
import { ScrollToBottomButton } from './ScrollToBottomButton'
import { TranscriptPromptRailSlot } from './TranscriptPromptRailSlot'
import { TranscriptRows } from './TranscriptRows'
import { TranscriptLoadEdge, TranscriptTopEdge } from './TranscriptWindowEdges'

export interface TranscriptViewportInput {
  readonly rows: readonly ChatRow[]
  readonly context: ChatRowRenderContext
  readonly isLoading: boolean
  readonly lastUserMessageId: string | null
  readonly pendingSend: PendingSend | null
  readonly onPendingSendConsumed: () => void
  /** Whether this view is the one that keeps the Session's send (its branch is known). */
  readonly canConsumePendingSend: boolean
  readonly onToggleTurnFold: (turnKey: string) => void
  readonly sessionCreatedAt: number | null
  /** History the Host still holds above the loaded window, read on demand. */
  readonly remoteHistory?: TranscriptRemoteHistory | null
}

interface TranscriptViewportProps {
  readonly positionKey: string
  readonly input: TranscriptViewportInput
  readonly trailing: ReactNode
  readonly renderVisibleMessageRows?: (nodeIds: readonly string[], rows: ReactNode) => ReactNode
}

/**
 * The scrolling transcript for one Session branch (ADR 0036).
 *
 * Keyed by Session and branch by its parent, so a switch builds a fresh window around that
 * branch's own saved reading position instead of slicing the previous branch's rows.
 */
export function TranscriptViewport({
  positionKey,
  input,
  trailing,
  renderVisibleMessageRows,
}: TranscriptViewportProps) {
  const { rows, isLoading, lastUserMessageId, pendingSend, onPendingSendConsumed } = input
  const keys = chatRowKeys(rows)
  const { session, showScrollToBottom, showScrollbar, pendingRestore, boundsLikeFollower } =
    useTranscriptViewport(positionKey, keys.length > 0)
  const anchorKey =
    pendingRestore === null ? null : resolveTranscriptRowKey(pendingRestore.key, rows, keys)
  const transcriptWindow = useTranscriptWindowRange({
    rows,
    keys,
    anchorKey,
    isFollowing: () => session.controller.isFollowing,
    boundsLikeFollower,
  })
  const edge = useTranscriptRemoteHistory(
    anchorKey,
    pendingRestore?.attempt ?? 0,
    keys,
    input,
    transcriptWindow,
  )
  const { exiting, clearExiting } = useTurnSettlePresentation({
    rows,
    keys,
    start: transcriptWindow.start,
    end: transcriptWindow.end,
    isLoading,
    viewport: session,
    onToggleTurnFold: input.onToggleTurnFold,
  })
  const edges = useTranscriptEdgeLoading({
    viewport: session,
    loadEarlier: edge.loadEarlier,
    loadLater: transcriptWindow.loadLater,
  })

  useTranscriptCommitLayout({
    session,
    rows,
    keys,
    sentKey: pendingSentRowKey(pendingSend, lastUserMessageId),
    onPendingSendConsumed,
    canConsumePendingSend: input.canConsumePendingSend,
    hasLater: transcriptWindow.hasLater,
    showNewest: transcriptWindow.showNewest,
  })

  const visibleRows = rows.slice(transcriptWindow.start, transcriptWindow.end)
  const visibleKeys = keys.slice(transcriptWindow.start, transcriptWindow.end)
  const renderedRows = (
    <TranscriptRows
      rows={visibleRows}
      keys={visibleKeys}
      context={input.context}
      exiting={exiting}
      onExited={clearExiting}
    />
  )

  return (
    <div className="relative flex flex-1 flex-col overflow-hidden">
      <div
        ref={(element) => session.attach('scroller', element)}
        role="log"
        aria-label="Chat messages"
        aria-busy={isLoading}
        // `scroll-pb-12`: a control the keyboard focuses lands clear of where Scroll to bottom
        // floats (`bottom-3`, about 2.5rem with the pill), since focusing it above the end shows
        // the pill. In the main window at 800 x 600 and 125%, Shift+Tab from an opened card put
        // focus in the transcript under the pill (the layout check).
        className={cn(
          'flex flex-1 scroll-pb-12 flex-col overflow-y-auto chat-scroll [overflow-anchor:none]',
          showScrollbar && 'is-scrolling',
        )}
        {...session.scrollerHandlers}
      >
        <TranscriptColumn session={session}>
          <div aria-live="polite" className="sr-only">
            {transcriptWindow.announcement}
          </div>
          <TranscriptTopEdge
            hasEarlier={edge.hasEarlier}
            hasRows={keys.length > 0}
            rangeStart={transcriptWindow.start}
            createdAt={input.sessionCreatedAt}
            sentinelRef={edges.earlierRef}
            onLoad={edge.loadEarlier}
          />
          {renderVisibleMessageRows
            ? renderVisibleMessageRows(visibleMessageNodeIds(visibleRows), renderedRows)
            : renderedRows}
          {transcriptWindow.hasLater ? (
            <TranscriptLoadEdge
              key={`later:${String(transcriptWindow.end)}`}
              label="Load newer messages"
              sentinelRef={edges.laterRef}
              onLoad={transcriptWindow.loadLater}
            />
          ) : null}
          {trailing}
        </TranscriptColumn>
      </div>

      <TranscriptPromptRailSlot input={input} keys={keys} session={session} />
      <ScrollToBottomButton
        visible={showScrollToBottom || transcriptWindow.hasLater}
        working={isLoading}
        onClick={() => {
          if (transcriptWindow.hasLater) transcriptWindow.showNewest()
          session.scrollToBottom()
        }}
      />
    </div>
  )
}

/** The scrolled column: the rows, then the end space the viewport sizes below them. */
function TranscriptColumn({
  session,
  children,
}: {
  readonly session: TranscriptViewportSession
  readonly children: ReactNode
}) {
  // shrink-0, here and on the rows, or the column shrinks to the viewport and the ResizeObserver on
  // its rows, which follows streamed tokens that re-render only their bubble (B2), never sees them
  // grow.
  return (
    <div
      ref={(element) => session.attach('content', element)}
      data-chat-transcript-container
      className="@container/transcript flex min-h-full shrink-0 flex-col"
    >
      {/* Everything but the end space: the viewport writes the end space from the ResizeObserver
        that watches these rows, and a box it watched would change in its own callback. */}
      <div ref={(element) => session.attach('rows', element)} className="flex shrink-0 flex-col">
        {children}
      </div>
      <div
        ref={(element) => session.attach('endSpace', element)}
        aria-hidden="true"
        data-transcript-end-space
        className="shrink-0"
      />
    </div>
  )
}
