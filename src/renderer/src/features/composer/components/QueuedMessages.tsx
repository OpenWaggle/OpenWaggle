import type { SessionId } from '@shared/types/brand'
import { type ComponentProps, useRef, useState } from 'react'
import { type SessionFollowUpQueueSnapshot, useSessionFollowUpQueue } from '@/features/chat/hooks'
import { chatComposerInput } from '@/features/chat/lib'
import {
  selectPendingSteerFollowUps,
  useBranchSummaryStore,
  useOptimisticSteerStore,
} from '@/features/chat/state'
import { useChatSurfaceSize } from '@/shared/hooks/useChatSurfaceSize'
import { type DockedCardFold, useDockedCardFold } from '@/shared/hooks/useDockedCardFold'
import { useDockedCardTopInView } from '@/shared/hooks/useDockedCardTopInView'
import { useLeavingRowFocus } from '@/shared/hooks/useLeavingRowFocus'
import { useRoomToPinLine } from '@/shared/hooks/useRoomToPinLine'
import { DOCKED_ROW_ATTRIBUTE } from '@/shared/lib/dock-room'
import { focusedByKeyboard, revealInDock } from '@/shared/lib/docked-card-reveal'
import { QUEUED_MESSAGE_ROW_SELECTOR } from '../lib/queued-message-drag'
import { useQueueControls } from '../hooks/useQueueControls'
import { useQueuedMessageArrangement } from '../hooks/useQueuedMessageArrangement'
import { useQueuedMessageDismiss } from '../hooks/useQueuedMessageDismiss'
import { useQueuedMessageEdit } from '../hooks/useQueuedMessageEdit'
import { sendAsMeStartsNow } from '../lib/send-as-me'
import {
  draftBusyReason,
  selectDraftActivity,
  useComposerActivityStore,
} from '../state/composer-activity-store'
import { useComposerStore } from '../state/composer-store'
import {
  selectQueuedMessageChanges,
  useQueuedMessageChangesStore,
  withQueuedMessageChanges,
} from '../state/queued-message-changes-store'
import { ComposerDock } from './ComposerDock'
import { QueueHeader } from './QueueHeader'
import { QueuedMessagesFoldedLine } from './QueueHeaderRow'
import { QueuedMessageList } from './QueuedMessageList'
import { followUpQueueAnnouncement, QueueUnavailableNotice } from './QueueUnavailableNotice'
import type { QueuedMessageRowActions } from './queued-message-row-types'

interface QueuedMessagesProps {
  readonly sessionId: SessionId | null
  readonly onSteer: (messageId: string) => Promise<void>
  readonly isStreaming: boolean
  readonly onToast: (message: string) => void
}

/**
 * Queued messages panel that docks above the Composer, the last of the docked cards, so nothing
 * comes between it and the composer.
 *
 * The Composer fills 100% of the parent container. The queue stays inset just
 * inside the composer's rounded shoulders so it reads like a docked tab rather
 * than a separate full-width panel.
 */
/** "Send as me" starts a message at once only when the Host would (`sendAsMeStartsNow`). */
function sendsNowIdsOf(
  queue: SessionFollowUpQueueSnapshot['items'],
  snapshot: SessionFollowUpQueueSnapshot,
  isStreaming: boolean,
) {
  return new Set(
    queue
      .filter((item) => item.deliveryState === 'needs_attention')
      .filter((item) => sendAsMeStartsNow({ queue: snapshot, followUpId: item.id, isStreaming }))
      .map((item) => item.id),
  )
}

/** An edit must not interleave with composer work in flight or a branch-summary prompt. */
function useCanBeginQueuedEdit(sessionId: SessionId | null, editOpen: boolean) {
  const visibleKey = useComposerStore((state) => state.activeDraftContextKey)
  const sessionKey = visibleKey?.includes(`session:${String(sessionId)}:`) ? visibleKey : null
  const composerBusy =
    draftBusyReason(useComposerActivityStore(selectDraftActivity(sessionKey))) !== null
  const branchSummaryOpen = useBranchSummaryStore((state) => state.prompt !== null)
  return !editOpen && !composerBusy && !branchSummaryOpen
}

/** What a screen reader hears of the queue: its state, and each move made in it. */
function QueueAnnouncements({
  queue,
  arrangement,
}: {
  readonly queue: string
  readonly arrangement: { readonly nonce: number; readonly text: string }
}) {
  return (
    <>
      <span aria-live="polite" className="sr-only" role="status">
        {queue}
      </span>
      <span aria-live="polite" className="sr-only">
        <span key={arrangement.nonce}>{arrangement.text}</span>
      </span>
    </>
  )
}

/** Where an opened queue starts in a small chat: its first message, the next to send. */
const FIRST_ROW = `[${DOCKED_ROW_ATTRIBUTE}]`

/** The queue's heading and rows while it is open, and its line where it folds. */
function FoldingQueue({
  fold,
  header,
  list,
  line,
}: {
  readonly fold: DockedCardFold
  readonly header: Omit<ComponentProps<typeof QueueHeader>, 'count' | 'line'>
  readonly list: ComponentProps<typeof QueuedMessageList>
  readonly line: Omit<ComponentProps<typeof QueuedMessagesFoldedLine>, 'expanded' | 'onToggle'>
}) {
  return (
    <>
      {fold.folded ? null : (
        <QueueHeader count={list.queue.length} line={fold.foldable} {...header} />
      )}
      {fold.folded ? null : <QueuedMessageList {...list} />}
      {fold.foldable || fold.folded ? (
        <QueuedMessagesFoldedLine
          {...line}
          expanded={!fold.folded}
          onToggle={fold.folded ? fold.open : () => fold.fold()}
        />
      ) : null}
    </>
  )
}

/**
 * How the queue docks in a small chat. Opened, it starts at its first message, below its pinned
 * heading, unless a request opened above it shows first. Folded in a short chat, its line pins on
 * the composer where there is room (`useRoomToPinLine`).
 */
function useQueueInDock(sessionId: SessionId | null, count: number) {
  const dockRef = useRef<HTMLDivElement>(null)
  // Folded or opened by the user for this Session only: another Session's queue starts over.
  const fold = useDockedCardFold(dockRef, sessionId, 'queue')
  const { narrow, short } = useChatSurfaceSize()
  const shellRef = useRef<HTMLDivElement>(null)
  // Only while its line is there: the queue is empty until a message is queued. In a narrow chat
  // too: there the line scrolled away under a card opened above it, and that card's Hide was not
  // where its line's toggle had been (167px lower for a question in a 420 x 600 pop-out).
  const bottomLine = (narrow || short) && fold.folded && sessionId !== null && count > 0
  const pinnedAtBottom = useRoomToPinLine(shellRef, bottomLine)
  const opened = (narrow || short) && !fold.folded && count > 0
  useDockedCardTopInView(dockRef, opened, sessionId ?? '', {
    first: FIRST_ROW,
    startsWhen: 'noneOpenedAbove',
  })
  // A dismissed message leaves at the click: its Dismiss hands focus to the next message's, and
  // the last one, which takes the dock with it, to the composer.
  const leavingFocus = useLeavingRowFocus<HTMLDivElement>({
    rows: QUEUED_MESSAGE_ROW_SELECTOR,
    fallback: () => (count === 0 ? chatComposerInput() : null),
  })
  return { dockRef, shellRef, fold, narrow, short, bottomLine, pinnedAtBottom, leavingFocus }
}

export function QueuedMessages(props: QueuedMessagesProps) {
  const { sessionId, onSteer, isStreaming, onToast } = props
  const { snapshot, error, refresh, withdraw, current } = useSessionFollowUpQueue(sessionId)
  const controls = useQueueControls(sessionId, onToast)
  const pendingPromotions = useOptimisticSteerStore(selectPendingSteerFollowUps(sessionId))
  const pendingChanges = useQueuedMessageChangesStore(selectQueuedMessageChanges(sessionId))
  // Reserved by a pending steering promotion: hidden from the dock and locked in place.
  const pendingIds = new Set(pendingPromotions)
  // Withdrawals and moves the Host has not settled show at once, on top of its queue.
  const queue = withQueuedMessageChanges(
    snapshot.items.filter((item) => !pendingIds.has(item.id)),
    pendingChanges,
    snapshot.revision,
  )
  const queuedEdit = useQueuedMessageEdit(sessionId, onToast)
  const dismiss = useQueuedMessageDismiss(sessionId, {
    withdraw,
    current,
    endWithdrawnEdit: queuedEdit.endWithdrawnEdit,
    onToast,
  })
  // Destructured: reading a ref off the hook's result during render made the compiler skip this.
  const { listRef, listDragHandlers, ...arrangement } = useQueuedMessageArrangement(
    sessionId,
    queue,
    onToast,
  )
  const canBeginEdit = useCanBeginQueuedEdit(sessionId, queuedEdit.edit !== null)
  // One message open at a time, so opening a long prompt cannot stack with another.
  const [expandedId, setExpandedId] = useState<string | null>(null)
  const { dockRef, shellRef, fold, narrow, short, bottomLine, pinnedAtBottom, leavingFocus } =
    useQueueInDock(sessionId, queue.length)

  const rowActions: QueuedMessageRowActions = {
    onDismiss: dismiss,
    onSteer: (followUpId) => void onSteer(followUpId),
    onAdopt: (followUpId) => void controls.sendAsMe(followUpId),
    onEdit: (followUpId) => {
      // In a short chat the edit gets the room: the queue folds to its line, leaving focus to the
      // edit, which puts it in the composer. A taller chat has room for both, and the user did
      // not hide the queue, so it opens again when the chat grows.
      if (short) fold.yieldRoom()
      void queuedEdit.begin(followUpId)
    },
    onMove: arrangement.onMove,
    onToggleExpanded: (followUpId) =>
      setExpandedId((current) => (current === followUpId ? null : followUpId)),
    onDragStart: arrangement.onDragStart,
    onDragEnd: arrangement.onDragEnd,
  }

  const queueState = {
    headNeedsAttention: queue[0]?.deliveryState === 'needs_attention',
    isChangingState: controls.isChangingState,
    queueState: snapshot.state,
    // Pausing lets the user change Session settings before resuming.
    onResume: () => void controls.changeQueueState(false),
    onPause: () => void controls.changeQueueState(true),
  }
  const queueUnavailable = sessionId !== null && error !== null
  const showDock = sessionId !== null && (queue.length > 0 || queueUnavailable)

  return (
    <>
      <QueueAnnouncements
        queue={followUpQueueAnnouncement({
          hasSession: sessionId !== null,
          unavailable: queueUnavailable,
          count: queue.length,
          queueState: snapshot.state,
        })}
        arrangement={arrangement.announcement}
      />
      {showDock ? (
        <ComposerDock
          bottomLine={bottomLine}
          className="flex flex-col gap-1.5 px-2.5 pt-2 pb-1.5 pointer-coarse:gap-3"
          folded={fold.folded}
          pinnedAtBottom={pinnedAtBottom}
          ref={shellRef}
        >
          {queueUnavailable ? <QueueUnavailableNotice error={error} onRetry={refresh} /> : null}

          {queue.length > 0 ? (
            <div
              className="contents"
              ref={dockRef}
              // In a small chat the rows scroll between the pinned heading and line: what takes
              // focus from the keyboard shows between them, not under them.
              onFocus={(event) => {
                if ((narrow || short) && focusedByKeyboard(event.target)) {
                  revealInDock(event.currentTarget, event.target)
                }
              }}
            >
              <div className="contents" {...leavingFocus}>
                <FoldingQueue
                  fold={fold}
                  header={{ ...queueState, pauseReason: snapshot.pauseReason }}
                  line={{ ...queueState, queue }}
                  list={{
                    actions: rowActions,
                    dragHandlers: listDragHandlers,
                    listRef,
                    queue,
                    rows: {
                      expandedId,
                      isStreaming,
                      adoptingId: controls.adoptingId,
                      sendsNowIds: sendsNowIdsOf(queue, snapshot, isStreaming),
                      canBeginEdit,
                      edit: queuedEdit.edit,
                    },
                  }}
                />
              </div>
            </div>
          ) : null}
        </ComposerDock>
      ) : null}
    </>
  )
}
