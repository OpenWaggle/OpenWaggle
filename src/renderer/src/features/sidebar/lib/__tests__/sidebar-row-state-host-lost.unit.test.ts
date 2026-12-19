import { SessionId } from '@shared/types/brand'
import type { SessionSummary } from '@shared/types/session'
import { describe, expect, it } from 'vitest'
import { sessionHasInterruptedRun } from '../sidebar-row-state'

const LOST_AT = 5_000

function session(latestRun?: SessionSummary['latestRun']) {
  const summary: SessionSummary = {
    id: SessionId('session-lost'),
    title: 'Lost Run',
    projectPath: '/repo',
    createdAt: 1,
    updatedAt: 1,
    ...(latestRun === undefined ? {} : { latestRun }),
  }
  return summary
}

// QA round 6 of #599: a killed Host's Session kept saying "Working" in the sidebar.
describe('a Session whose Run the window lost with its Session Host', () => {
  it('reads as interrupted while the Host has only its record of the Run as active', () => {
    const lost = { runId: 'run-1', lostAt: LOST_AT }

    expect(sessionHasInterruptedRun(session({ status: 'active', updatedAt: 1_000 }), lost)).toBe(
      true,
    )
  })

  it("follows the Host's newer record of the Run once a Host starts again", () => {
    const lost = { runId: 'run-1', lostAt: LOST_AT }

    expect(
      sessionHasInterruptedRun(session({ status: 'completed', updatedAt: LOST_AT + 1 }), lost),
    ).toBe(false)
    expect(
      sessionHasInterruptedRun(
        session({ status: 'interrupted-by-host-loss', updatedAt: LOST_AT + 1 }),
        lost,
      ),
    ).toBe(true)
  })
})
