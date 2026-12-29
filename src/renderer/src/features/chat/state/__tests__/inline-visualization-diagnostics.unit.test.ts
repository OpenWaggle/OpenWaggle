import { SessionId } from '@shared/types/brand'
import { describe, expect, it } from 'vitest'
import {
  type InlineVisualizationDiagnosticsEvent,
  reportInlineVisualizationDiagnostics,
  subscribeInlineVisualizationDiagnostics,
} from '../inline-visualization-diagnostics'

describe('inline visualization diagnostics', () => {
  it('delivers every event to every listener, even after one throws', () => {
    const received: InlineVisualizationDiagnosticsEvent[] = []
    const stopThrowing = subscribeInlineVisualizationDiagnostics(() => {
      throw new Error('listener failed')
    })
    const stop = subscribeInlineVisualizationDiagnostics((event) => received.push(event))
    const mounted: InlineVisualizationDiagnosticsEvent = {
      kind: 'mounted',
      instanceId: 'instance-1',
      sessionId: SessionId('session-1'),
      sourcePath: '/visualizations/chart.html',
    }

    reportInlineVisualizationDiagnostics(mounted)
    stop()
    stopThrowing()
    reportInlineVisualizationDiagnostics({ kind: 'unmounted', instanceId: 'instance-1' })

    expect(received).toEqual([mounted])
  })
})
