import type { SessionId } from '@shared/types/brand'
import { useEffect } from 'react'
import { reportInlineVisualizationDiagnostics } from '../state/inline-visualization-diagnostics'
import {
  type ActiveSessionForVisualizationReporting,
  ensureInlineVisualizationOutcomeReporting,
} from '../state/inline-visualization-outcome-reporter'

/**
 * Reports a visualization's mount and unmount to the diagnostics contract, and a source the host
 * could not register (the frame itself reports what it went through, in the frame hook).
 */
export function useInlineVisualizationMountDiagnostics(input: {
  readonly instanceId: string
  readonly sessionId: SessionId
  readonly sourcePath: string
  readonly registrationFailed: boolean
  readonly readActiveSession?: () => ActiveSessionForVisualizationReporting | null
}) {
  const { instanceId, sessionId, sourcePath, registrationFailed, readActiveSession } = input
  useEffect(() => {
    if (readActiveSession) ensureInlineVisualizationOutcomeReporting(readActiveSession)
    reportInlineVisualizationDiagnostics({ kind: 'mounted', instanceId, sessionId, sourcePath })
    return () => {
      reportInlineVisualizationDiagnostics({ kind: 'unmounted', instanceId })
    }
  }, [instanceId, readActiveSession, sessionId, sourcePath])
  useEffect(() => {
    if (!registrationFailed) return
    reportInlineVisualizationDiagnostics({
      kind: 'source-unavailable',
      instanceId,
      reason: 'read-failed',
    })
  }, [instanceId, registrationFailed])
}
