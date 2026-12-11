import { SessionId } from '@shared/types/brand'
import { beforeEach, expect, it, vi } from 'vitest'

/*
 * Decision 20: a Session deleted anywhere closes its pop-out; one archived by something else, such
 * as Hive cleanup or the CLI, leaves it open with its notice.
 */
const mocks = vi.hoisted(() => ({
  closeDeleted: vi.fn(),
  broadcast: vi.fn(),
}))

vi.mock('../../utils/broadcast', () => ({
  broadcastToWindows: mocks.broadcast,
  broadcastAgentEvent: vi.fn(),
}))
vi.mock('../../session-pop-out-access', () => ({
  closeDeletedSessionPopOut: mocks.closeDeleted,
}))

const { relaySessionHostEvent } = await import('../session-host-renderer-bridge')

const SESSION = SessionId('popped-out')

function relayListChange(change: 'deleted' | 'archived') {
  relaySessionHostEvent({
    cursor: { hostInstanceId: 'host', sequence: 1 },
    timestamp: 1,
    payload: { kind: 'session-list-changed', sessionId: SESSION, change },
  })
}

beforeEach(() => {
  mocks.closeDeleted.mockClear()
  mocks.broadcast.mockClear()
})

it('closes the pop-out of a deleted Session, and still tells every window', () => {
  relayListChange('deleted')

  expect(mocks.closeDeleted).toHaveBeenCalledExactlyOnceWith(SESSION)
  expect(mocks.broadcast).toHaveBeenCalledWith('session-host:event', expect.anything())
})

it('leaves the pop-out of an archived Session open', () => {
  relayListChange('archived')

  expect(mocks.closeDeleted).not.toHaveBeenCalled()
})
