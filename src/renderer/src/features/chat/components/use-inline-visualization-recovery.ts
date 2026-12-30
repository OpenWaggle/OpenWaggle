import type { SessionId } from '@shared/types/brand'
import { useCallback, useLayoutEffect, useState } from 'react'
import {
  clearInlineVisualizationState,
  retainedInlineVisualizationState,
  retainInlineVisualizationState,
} from '../state/inline-visualization-state'

/**
 * What a visualization that stopped offers (ADR 0111). The last state it reported stays retained,
 * so Retry restores it; Start fresh drops it first.
 */
export function useInlineVisualizationRecovery(input: {
  readonly sessionId: SessionId
  readonly sourcePath: string
  readonly instanceId: string
  /** The host could not register the frame: its error card shows instead of the visualization. */
  readonly registrationFailed: boolean
  readonly unpin: () => void
  readonly releaseRegistration: () => void
}) {
  const { sessionId, sourcePath, instanceId, registrationFailed, unpin, releaseRegistration } =
    input
  const [hasSavedState, setHasSavedState] = useState(false)
  const handleUnavailable = useCallback(
    (reason: string) => {
      clearInlineVisualizationState(instanceId)
      setHasSavedState(retainedInlineVisualizationState(sessionId, sourcePath) !== null)
      // A hung frame stays mounted and pinned with its last paint; only replacing ends release it.
      if (reason !== 'unresponsive') {
        unpin()
        releaseRegistration()
      }
    },
    [instanceId, releaseRegistration, sessionId, sourcePath, unpin],
  )
  // An unavailable frame must stop contributing context in the same commit as its error UI,
  // before a user action can read the failed visualization state.
  useLayoutEffect(() => {
    if (registrationFailed) clearInlineVisualizationState(instanceId)
  }, [instanceId, registrationFailed])
  const prepareRestart = (fresh: boolean) => {
    if (fresh) retainInlineVisualizationState(sessionId, sourcePath, null)
    setHasSavedState(false)
    clearInlineVisualizationState(instanceId)
    unpin()
  }
  return { hasSavedState, handleUnavailable, prepareRestart }
}
