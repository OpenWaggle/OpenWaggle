import { SessionId } from '@shared/types/brand'
import * as Effect from 'effect/Effect'
import { beforeEach, describe, expect, it, vi } from 'vitest'

/*
 * Decision 20: the user's archive or delete from a window closes the Session's pop-out and drops
 * its drafts. The Session is marked before the Host is asked, since the Host's `deleted` event may
 * close the pop-out before the channel's answer does.
 */
interface CapturedOptions {
  readonly prepareRemoteArgs?: (event: unknown, ...args: unknown[]) => readonly unknown[]
  readonly afterRemote?: (result: unknown, ...args: unknown[]) => Effect.Effect<void>
  readonly afterRemoteFailure?: (...args: unknown[]) => void
}

const captured = vi.hoisted(() => new Map<string, CapturedOptions>())
const access = vi.hoisted(() => ({
  expect: vi.fn(),
  settle: vi.fn(),
  discard: vi.fn(),
}))

vi.mock('../typed-ipc', () => ({
  hostHandle: (channel: string, options: CapturedOptions = {}) => {
    captured.set(channel, options)
  },
}))
vi.mock('../session-catalog-handler', () => ({ registerSessionCatalogHandlers: () => undefined }))
vi.mock('../../session-pop-out-access', () => ({
  expectUserRemovalOfSessionPopOut: access.expect,
  settleUserRemovalOfSessionPopOut: access.settle,
  discardRemovedSessionPopOut: access.discard,
}))

const { registerSessionDetailsHandlers } = await import('../session-details-handler')
const { registerSessionsHandlers } = await import('../sessions-handler')

const SESSION = SessionId('popped-out')
const OTHER = SessionId('other')

beforeEach(() => {
  captured.clear()
  access.expect.mockClear()
  access.settle.mockClear()
  access.discard.mockClear()
  registerSessionDetailsHandlers()
  registerSessionsHandlers()
})

describe.each([
  ['sessions:delete', 'delete'],
  ['sessions:archive', 'archive'],
])('%s from a window', (channel, kind) => {
  it('marks the Session first, then closes its pop-out once the Host has done it', async () => {
    const options = captured.get(channel)

    expect(options?.prepareRemoteArgs?.({}, SESSION, { removingProject: false })).toEqual([
      SESSION,
      { removingProject: false },
    ])
    expect(access.expect).toHaveBeenCalledExactlyOnceWith(SESSION, kind)
    expect(access.discard).not.toHaveBeenCalled()

    const after = options?.afterRemote?.(undefined, SESSION)
    if (after) await Effect.runPromise(after)
    expect(access.discard).toHaveBeenCalledExactlyOnceWith(SESSION, kind)
  })

  it('keeps the pop-out, and unmarks the Session, when the Host refused', () => {
    captured.get(channel)?.afterRemoteFailure?.(SESSION)

    expect(access.settle).toHaveBeenCalledExactlyOnceWith(SESSION, kind)
    expect(access.discard).not.toHaveBeenCalled()
  })
})

// The user's bulk removals are the user's own too.
describe('the Archived list’s removals', () => {
  it('marks and then discards every Session "Delete" names', async () => {
    const options = captured.get('sessions:delete-archived-sessions')
    options?.prepareRemoteArgs?.({}, [SESSION, OTHER])
    expect(access.expect.mock.calls).toEqual([
      [SESSION, 'delete'],
      [OTHER, 'delete'],
    ])

    const after = options?.afterRemote?.(undefined, [SESSION, OTHER])
    if (after) await Effect.runPromise(after)
    expect(access.discard.mock.calls).toEqual([
      [SESSION, 'delete'],
      [OTHER, 'delete'],
    ])
    options?.afterRemoteFailure?.([SESSION])
    expect(access.settle).toHaveBeenCalledExactlyOnceWith(SESSION, 'delete')
  })

  it('marks the Sessions "Archive again" names, and nothing for a restore or a branch', () => {
    const options = captured.get('sessions:set-archived-items')
    const items = [
      { ref: { kind: 'session', sessionId: SESSION } },
      { ref: { kind: 'branch', sessionId: OTHER, branchId: 'b' } },
    ]
    options?.prepareRemoteArgs?.({}, { archived: false, items })
    expect(access.expect).not.toHaveBeenCalled()

    options?.prepareRemoteArgs?.({}, { archived: true, items })
    expect(access.expect).toHaveBeenCalledExactlyOnceWith(SESSION, 'archive')
  })

  it('marks nothing for a request the Host will refuse', () => {
    captured.get('sessions:set-archived-items')?.prepareRemoteArgs?.({}, { archived: 'yes' })
    captured.get('sessions:delete-archived-sessions')?.prepareRemoteArgs?.({}, 'not ids')
    expect(access.expect).not.toHaveBeenCalled()
  })
})
