import type { SessionId } from '@shared/types/brand'
import type { UIMessage } from '@shared/types/chat-ui'
import type { SessionRunStopper } from '@shared/types/session-run-activity'
import type { TurnCheckpointSummary } from '@shared/types/turn-diff'
import { useDiffScopeStore, useSessionTurns } from '@/features/diff-panel'

type TurnRevealNavigate = (options: {
  to: '/sessions/$sessionId'
  params: { sessionId: string }
  search: (previous: Record<string, unknown>) => Record<string, unknown>
}) => Promise<void> | void

/**
 * When the transcript reads its turns again. A settled Run's turn, with who stopped it (#667), is
 * there once the Run ends and once its stored messages replace the streamed ones; the message
 * count alone can stay the same through both.
 */
export function turnRefreshToken(messages: readonly UIMessage[], isLoading: boolean) {
  const lastMessageId = messages.at(-1)?.id ?? ''
  return `${String(messages.length)}:${lastMessageId}:${isLoading ? 'running' : 'settled'}`
}

/**
 * Transcript turn-reveal (WS6b): maps assistant messages to their Turn
 * checkpoint via the checkpoint anchor node id, and reveals a turn's diff by
 * selecting it and opening the diff panel.
 */
export function useTurnReveal(
  activeSessionId: SessionId | null,
  navigate: TurnRevealNavigate,
  refreshToken: number | string = 0,
) {
  const turns = useSessionTurns(activeSessionId, refreshToken)
  const turnAnchorMessageIds = new Set(
    turns.flatMap((turn) => (turn.anchorNodeId ? [turn.anchorNodeId] : [])),
  )
  const turnDurationsByAnchorMessageId = (() => {
    const durations = new Map<string, number>()
    for (const turn of turns) {
      if (!turn.anchorNodeId || turn.startedAt === undefined || turn.startedAt === null) continue
      const durationMs = turn.createdAt - turn.startedAt
      if (durationMs > 0) durations.set(turn.anchorNodeId, durationMs)
    }
    return durations
  })()
  // Who stopped each interrupted turn, by the message its stop line follows (#667).
  const runStoppersByAnchorMessageId = (() => {
    const stoppers = new Map<string, SessionRunStopper>()
    for (const turn of turns) {
      if (turn.anchorNodeId && turn.stoppedBy) stoppers.set(turn.anchorNodeId, turn.stoppedBy)
    }
    return stoppers
  })()
  const turnsByAnchorNodeId = (() => {
    const byAnchor = new Map<string, TurnCheckpointSummary>()
    for (const turn of turns) {
      if (turn.anchorNodeId) byAnchor.set(turn.anchorNodeId, turn)
    }
    return byAnchor
  })()

  function handleViewTurnDiff(messageId: string, filePath?: string) {
    if (!activeSessionId) return
    const turn = turns.find((candidate) => candidate.anchorNodeId === messageId)
    if (!turn) return
    useDiffScopeStore.getState().selectTurn(String(activeSessionId), turn.turnId, filePath)
    void navigate({
      to: '/sessions/$sessionId',
      params: { sessionId: String(activeSessionId) },
      search: (previous) => ({ ...previous, panel: 'diff' }),
    })
  }

  return {
    turnAnchorMessageIds,
    turnDurationsByAnchorMessageId,
    runStoppersByAnchorMessageId,
    turnsByAnchorNodeId,
    handleViewTurnDiff,
  }
}
