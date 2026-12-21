import type { WorktreeLaunchSnapshot } from '@shared/types/background-run'
import type { UIMessage } from '@shared/types/chat-ui'
import type { SessionRunStopper } from '@shared/types/session-run-activity'
import type { AgentTransportCustomEvent } from '@shared/types/stream'
import type { WaggleMessageMetadata } from '@shared/types/waggle'
import type { StreamingPhaseState } from '@/features/chat/hooks/useStreamingPhase'
import { BEFORE_FIRST_MESSAGE, placeAgentLoopCards } from '../lib/agent-loop-card-placement'
import {
  createMessageRow,
  getSummaryRow,
  tryNestToolResultMessage,
} from '../lib/chat-message-row-model'
import { appendStatusRows, type ExtensionStatusRowInput } from '../lib/chat-status-row-model'
import {
  createCompactionRowAppender,
  createCompactionStatusRows,
} from '../lib/compaction-chat-row-model'
import {
  type MovedToProject,
  movedToProjectDividerIndex,
  movedToProjectRow,
} from '../lib/moved-to-project-row'
import { runStoppedRowsByMessageIndex } from '../lib/run-stopped-row'
import { showsOnlyHiddenSessionsToolCalls } from '../lib/sessions-tool-visibility'
import { applyTurnFolds, type TurnFoldInput } from '../lib/turn-fold'
import { markTurnReplies } from '../lib/turn-reply-actions'
import type { AgentInteractionEvent, ChatRow, ShownInterruptedRun } from '../lib/types-chat-row'
import { waitsOnUsageLimitPause } from '../lib/usage-limit-pause-model'
import { groupWaggleTurnRows, withWaggleTurnFailures } from '../lib/waggle-turn-rows'
import { createWorktreeLaunchRows, isWorktreeCreatedEvent } from '../lib/worktree-launch-row-model'
import { isInterruptedFirstSendLaunch } from '../state/background-run-launch-model'
import type { AgentCompactionStatus } from './useAgentChat.types'

interface BuildChatRowsParams {
  messages: UIMessage[]
  customMessages?: readonly AgentTransportCustomEvent[]
  interactionEvents?: readonly AgentInteractionEvent[]
  /** The message each persisted agent-loop event follows (`readAgentLoopEventsFromWorkspace`). */
  agentLoopAnchorMessageIds?: ReadonlyMap<string, string>
  isLoading: boolean
  isFinishing?: boolean
  error: Error | undefined
  lastUserMessage: string | null
  dismissedError: string | null
  sessionId: string | null
  waggleMetadataLookup: Readonly<Record<string, WaggleMessageMetadata>>
  phase: StreamingPhaseState
  interruptedRun?: ShownInterruptedRun
  /** The Session's latest Run was lost with its Host, even with its card dismissed. */
  latestRunLostWithHost?: boolean
  worktreeLaunch?: WorktreeLaunchSnapshot | null
  /** A first send is on its way to a Session that has not started running yet. */
  firstSendPending?: boolean
  compactionStatus?: AgentCompactionStatus | null
  /**
   * The messages `compactionStatus` anchors count: the chat's own, when the transcript shows a
   * window of the Session's path instead (ADR 0036). Defaults to `messages`.
   */
  compactionAnchorMessages?: readonly UIMessage[]
  /** Durable per-turn durations keyed by terminal assistant message id (turn checkpoints). */
  turnDurationsByAnchorMessageId?: ReadonlyMap<string, number>
  /** Who stopped each interrupted turn, keyed by its last assistant message id (#667). */
  runStoppersByAnchorMessageId?: ReadonlyMap<string, SessionRunStopper>
  /** Turn keys the user expanded in this session (fold state is in-memory). */
  expandedTurnKeys?: ReadonlySet<string>
  /** What the Run's Pi extensions say they are doing, shown on its status row. */
  extensionStatus?: ExtensionStatusRowInput
  /** A Chat the person moved to a project: the transcript shows where (ADR 0076). */
  movedFromChat?: MovedToProject
}

/** A first send that nothing (no launch step, no run, no reply) has answered yet. */
function isAwaitingFirstRun(params: BuildChatRowsParams, launchRows: readonly ChatRow[]) {
  return (
    params.firstSendPending === true &&
    params.interruptedRun === undefined &&
    launchRows.length === 0 &&
    !params.messages.some((message) => message.role === 'assistant')
  )
}

/** ADR 0034 fold inputs derived from the run's settled/active state. */
function appendInterruptedRunRow(rows: ChatRow[], params: BuildChatRowsParams) {
  if (!params.interruptedRun || params.isLoading) return
  rows.push({
    type: 'interrupted-run',
    runId: params.interruptedRun.runId,
    branchId: params.interruptedRun.branchId,
    runMode: params.interruptedRun.runMode,
    model: params.interruptedRun.model,
    interruptedAt: params.interruptedRun.interruptedAt,
    ...(params.interruptedRun.hostStopped ? { hostStopped: true } : {}),
    ...(params.interruptedRun.windowRecord ? { windowRecord: true } : {}),
  })
}

function toTurnFoldInput(params: BuildChatRowsParams) {
  const input: TurnFoldInput = {
    isLoading: params.isLoading,
    // A reset phase timer (0 on session load) is "unknown", not a zero-second run.
    settledRunDurationMs:
      params.isLoading || params.phase.totalElapsedMs <= 0 ? null : params.phase.totalElapsedMs,
    turnDurationsByAnchorMessageId: params.turnDurationsByAnchorMessageId ?? new Map(),
    interrupted:
      !params.isLoading &&
      (params.interruptedRun !== undefined || params.latestRunLostWithHost === true),
    expandedTurnKeys: params.expandedTurnKeys ?? new Set(),
  }
  return input
}

function placeCards(params: BuildChatRowsParams) {
  return placeAgentLoopCards({
    messages: params.messages,
    customMessages: (params.customMessages ?? []).filter((event) => !isWorktreeCreatedEvent(event)),
    interactionEvents: params.interactionEvents ?? [],
    ...(params.agentLoopAnchorMessageIds === undefined
      ? {}
      : { anchorMessageIdByEventKey: params.agentLoopAnchorMessageIds }),
  })
}

function movedToProjectDivider(params: BuildChatRowsParams) {
  if (!params.movedFromChat) return null
  const index = movedToProjectDividerIndex(params.messages, params.movedFromChat)
  return index === null
    ? null
    : { index, row: movedToProjectRow(params.sessionId, params.movedFromChat) }
}

function withoutErrorRow(rows: ChatRow[], from: number) {
  const index = rows.findIndex((row, rowIndex) => rowIndex >= from && row.type === 'error')
  if (index >= 0) rows.splice(index, 1)
}

export function buildChatRows(params: BuildChatRowsParams) {
  const rows: ChatRow[] = []
  const compactionRows = createCompactionStatusRows(
    params.compactionStatus,
    params.messages,
    params.compactionAnchorMessages,
  )
  const appendCompactionRowsAt = createCompactionRowAppender(rows, compactionRows)
  const launchRows = createWorktreeLaunchRows({
    sessionId: params.sessionId,
    ...(params.worktreeLaunch === undefined ? {} : { liveLaunch: params.worktreeLaunch }),
    customMessages: params.customMessages ?? [],
  })
  let didAppendLaunchRows = false
  const appendLaunchRows = () => {
    if (didAppendLaunchRows) return
    rows.push(...launchRows)
    didAppendLaunchRows = true
  }
  const cards = placeCards(params)
  const hasPlacedCards = cards.afterMessageIndex.size > 0
  const movedDivider = movedToProjectDivider(params)
  const stoppedRows = runStoppedRowsByMessageIndex(
    params.messages,
    params.runStoppersByAnchorMessageId,
  )
  const appendCardsAfter = (index: number) => {
    // Rows are rebuilt on every streamed delta: a transcript with none allocates nothing here.
    if (!hasPlacedCards && movedDivider === null && stoppedRows.size === 0) return
    const divider = movedDivider?.index === index ? [movedDivider.row] : []
    const placed = hasPlacedCards ? (cards.afterMessageIndex.get(index) ?? []) : []
    // A turn's stop line closes it: after the cards its Run placed there.
    const stopped = stoppedRows.get(index)
    const closing = stopped ? [...placed, stopped] : placed
    // Cards after a message came before the move; before the first message, after it.
    rows.push(
      ...(index === BEFORE_FIRST_MESSAGE ? [...divider, ...closing] : [...closing, ...divider]),
    )
  }
  const lastMessage = params.messages[params.messages.length - 1]
  const lastIsStreaming =
    params.isLoading &&
    params.compactionStatus?.type !== 'retrying' &&
    lastMessage?.role === 'assistant'
  let previousVisibleWaggleMeta: WaggleMessageMetadata | undefined

  const appendMessage = (message: UIMessage, index: number) => {
    const summaryRow = getSummaryRow(message)
    if (summaryRow) {
      rows.push(summaryRow)
      return
    }
    if (tryNestToolResultMessage(rows, message)) return

    const meta = params.waggleMetadataLookup[message.id]
    rows.push(
      createMessageRow({
        message,
        meta,
        previousVisibleWaggleMeta,
        isStreaming: lastIsStreaming && index === params.messages.length - 1,
        isLoading: params.isLoading,
      }),
    )
    if (meta && message.role === 'assistant') previousVisibleWaggleMeta = meta
  }

  appendCardsAfter(BEFORE_FIRST_MESSAGE)
  for (const [index, message] of params.messages.entries()) {
    appendCompactionRowsAt(index)
    if (message.role === 'assistant') appendLaunchRows()
    appendMessage(message, index)
    appendCardsAfter(index)
  }
  appendCompactionRowsAt(params.messages.length)

  appendLaunchRows()
  rows.push(...cards.withoutMessages)
  const statusFrom = rows.length
  appendStatusRows(rows, {
    ...params,
    awaitingFirstRun: isAwaitingFirstRun(params, launchRows),
    pausedForPerson: waitsOnUsageLimitPause(params.interactionEvents ?? []),
  })
  // A failed launch's card says why, with Retry, Work locally and Cancel: no second card for the
  // same failure, nor for an earlier one a refused Retry replaced. Only the error row goes; the
  // error still keeps "Finishing" and "Starting session" from showing. A launch the renderer marked
  // interrupted says nothing of the cause, so the Run's own error, such as a failed sign-in, stays.
  const launch = params.worktreeLaunch
  if (launch?.status === 'failed' && !isInterruptedFirstSendLaunch(launch)) {
    withoutErrorRow(rows, statusFrom)
  }
  appendInterruptedRunRow(rows, params)
  // After results nest into their calls: a message of hidden Worker waits leaves no row.
  // A failed Waggle response keeps its row, so its turn can still show the failure.
  const shownRows = rows.filter(
    (row) =>
      row.type !== 'message' ||
      (row.waggleMeta !== undefined && row.message.metadata?.error !== undefined) ||
      !showsOnlyHiddenSessionsToolCalls(row.message.parts),
  )
  return markTurnReplies(
    applyTurnFolds(
      withWaggleTurnFailures(groupWaggleTurnRows(shownRows), { isLoading: params.isLoading }),
      toTurnFoldInput(params),
    ),
    { isLoading: params.isLoading },
  )
}
