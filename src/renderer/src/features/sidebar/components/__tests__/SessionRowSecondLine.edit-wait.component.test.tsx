import { SessionId } from '@shared/types/brand'
import type { SessionSummary } from '@shared/types/session'
import { render, screen } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import { NO_QUEEN_WORKER_ATTENTION } from '../../lib/worker-attention'
import { DEFAULT_ROW_DISPLAY_PREFS } from '../../state/sidebar-view-fields'
import { SessionRowTelemetryBar } from '../SessionRowTelemetryBar'

function session(overrides: Partial<SessionSummary> = {}) {
  return {
    id: SessionId('session-target'),
    title: 'Target Session',
    projectPath: null,
    createdAt: 1,
    updatedAt: 1,
    ...overrides,
  } satisfies SessionSummary
}

function renderLine(target: SessionSummary) {
  return render(
    <SessionRowTelemetryBar
      session={target}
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

describe('Session row Follow-up edit wait', () => {
  it('says the Session is waiting on the user’s edit while a hold is live', () => {
    renderLine(session({ followUpEditHeldAt: 10 }))

    expect(screen.getByText('Waiting on your edit')).toBeInTheDocument()
  })

  it('shows nothing extra without a hold', () => {
    renderLine(session())

    expect(screen.queryByText('Waiting on your edit')).not.toBeInTheDocument()
  })
})
