import { SessionId } from '@shared/types/brand'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { fakeDesktopWindow } from '../../__tests__/desktop-window.test-harness'
import { registerMainWindow } from '../../app-windows'
import { installSessionPopOutAccess } from '../../session-pop-out-access'
import { relaySessionHostEvent } from '../session-host-renderer-bridge'

/*
 * Decision 20: a Session deleted anywhere closes its pop-out; one archived by something else, such
 * as Hive cleanup or the CLI, leaves it open with its notice. The pop-out's controller answers
 * through the real access port, and every window is a fake one in the real registry.
 */
const SESSION = SessionId('popped-out')

const sessionDeleted = vi.fn(async (_sessionId: SessionId) => undefined)
let main: ReturnType<typeof fakeDesktopWindow>

function relayListChange(change: 'deleted' | 'archived') {
  relaySessionHostEvent({
    cursor: { hostInstanceId: 'host', sequence: 1 },
    timestamp: 1,
    payload: { kind: 'session-list-changed', sessionId: SESSION, change },
  })
}

beforeEach(() => {
  sessionDeleted.mockClear()
  installSessionPopOutAccess({
    expectUserRemoval: vi.fn(),
    settleUserRemoval: vi.fn(),
    discardSession: vi.fn(async () => undefined),
    sessionDeleted,
    focusSession: () => false,
    quitCancelled: vi.fn(),
  })
  main = fakeDesktopWindow()
  registerMainWindow(main.window)
})

afterEach(() => {
  main.close()
})

it('closes the pop-out of a deleted Session, and still tells every window', () => {
  relayListChange('deleted')

  expect(sessionDeleted).toHaveBeenCalledExactlyOnceWith(SESSION)
  expect(main.sent.map(([channel]) => channel)).toContain('session-host:event')
})

it('leaves the pop-out of an archived Session open', () => {
  relayListChange('archived')

  expect(sessionDeleted).not.toHaveBeenCalled()
  expect(main.sent.map(([channel]) => channel)).toContain('session-host:event')
})
