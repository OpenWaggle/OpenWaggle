import { VISUALIZATION_CHECK_STATUS_EVENT } from '@shared/constants/visualization-check'
import { SessionId } from '@shared/types/brand'
import type { JsonValue } from '@shared/types/json'
import type { AgentTransportEvent } from '@shared/types/stream'
import { beforeEach, describe, expect, it } from 'vitest'
import {
  trackVisualizationCheckStatus,
  useVisualizationCheckStatusStore,
} from '../visualization-check-status-store'

const SESSION_ID = SessionId('session-1')
const PATH = '/work/chart.html'

function statusEvent(value: JsonValue, name: string = VISUALIZATION_CHECK_STATUS_EVENT) {
  return { type: 'custom', name, value, timestamp: 1 } satisfies AgentTransportEvent
}

const statusOf = (sessionId: SessionId, sourcePath: string) =>
  useVisualizationCheckStatusStore.getState().byKey.get(`${sessionId}\u0000${sourcePath}`)

describe('visualization check status store', () => {
  beforeEach(() => {
    useVisualizationCheckStatusStore.setState({ byKey: new Map() })
  })

  it('follows checking, fixing and idle for one source of one Session', () => {
    trackVisualizationCheckStatus(SESSION_ID, statusEvent({ sourcePath: PATH, state: 'checking' }))
    expect(statusOf(SESSION_ID, PATH)).toBe('checking')

    trackVisualizationCheckStatus(SESSION_ID, statusEvent({ sourcePath: PATH, state: 'fixing' }))
    expect(statusOf(SESSION_ID, PATH)).toBe('fixing')

    trackVisualizationCheckStatus(SESSION_ID, statusEvent({ sourcePath: PATH, state: 'idle' }))
    expect(statusOf(SESSION_ID, PATH)).toBeUndefined()
  })

  it('keys by Session and source path', () => {
    trackVisualizationCheckStatus(SESSION_ID, statusEvent({ sourcePath: PATH, state: 'fixing' }))

    expect(statusOf(SessionId('session-2'), PATH)).toBeUndefined()
    expect(statusOf(SESSION_ID, '/work/other.html')).toBeUndefined()
  })

  it.each([
    {
      name: 'another custom event',
      event: statusEvent({ sourcePath: PATH, state: 'fixing' }, 'worktree'),
    },
    { name: 'a value of the wrong shape', event: statusEvent({ sourcePath: PATH, state: 'done' }) },
    {
      name: 'no value',
      event: {
        type: 'custom',
        name: VISUALIZATION_CHECK_STATUS_EVENT,
        timestamp: 1,
      } satisfies AgentTransportEvent,
    },
  ])('ignores $name', ({ event }) => {
    trackVisualizationCheckStatus(SESSION_ID, event)

    expect(useVisualizationCheckStatusStore.getState().byKey.size).toBe(0)
  })
})
