import { SessionId } from '@shared/types/brand'
import { act, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'
import { useSessionPopOutStore } from '@/features/session-pop-out/state'
import { NO_QUEEN_WORKER_ATTENTION } from '../../lib/worker-attention'
import { DEFAULT_ROW_DISPLAY_PREFS } from '../../state/sidebar-view-fields'
import { SessionRowTelemetryBar } from '../SessionRowTelemetryBar'

const POPPED_OUT = SessionId('popped-out')

function renderLine(id: SessionId) {
  return render(
    <SessionRowTelemetryBar
      session={{ id, title: 'Title', projectPath: null, createdAt: 1, updatedAt: 1 }}
      prefs={DEFAULT_ROW_DISPLAY_PREFS}
      projectLabel=""
      shortcutIndex={null}
      workerAttention={NO_QUEEN_WORKER_ATTENTION}
      showLineageParent={false}
      workersExpanded={false}
      onToggleWorkers={null}
    />,
  )
}

describe('Session row while its Session is popped out', () => {
  afterEach(() => {
    useSessionPopOutStore.setState({ poppedOutSessionId: null, known: false })
  })

  it('reads "Popped out" on the telemetry bar, and stops when the Session returns', () => {
    act(() => useSessionPopOutStore.setState({ poppedOutSessionId: POPPED_OUT, known: true }))
    renderLine(POPPED_OUT)

    expect(screen.getByText('Popped out')).toBeInTheDocument()

    act(() => useSessionPopOutStore.setState({ poppedOutSessionId: null }))

    expect(screen.queryByText('Popped out')).not.toBeInTheDocument()
  })

  it('reads nothing extra on another Session’s row', () => {
    act(() => useSessionPopOutStore.setState({ poppedOutSessionId: POPPED_OUT, known: true }))
    renderLine(SessionId('other'))

    expect(screen.queryByText('Popped out')).not.toBeInTheDocument()
  })
})
