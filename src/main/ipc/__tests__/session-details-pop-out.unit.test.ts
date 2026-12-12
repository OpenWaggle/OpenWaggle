import type {
  ArchivedItemsChangeResult,
  ArchivedSessionsDeletionResult,
} from '@shared/types/archived-items'
import { SessionId } from '@shared/types/brand'
import * as Effect from 'effect/Effect'
import { beforeEach, describe, expect, it, vi } from 'vitest'

/*
 * Decision 20: the user's archive or delete from a window closes the Session's pop-out and drops
 * its drafts. The Session is marked before the Host is asked, since the Host's `deleted` event may
 * close the pop-out before the channel's answer does. The handlers reach the pop-out's controller
 * through the real access port; only the IPC registration is captured.
 */
interface CapturedOptions {
  readonly prepareRemoteArgs?: (event: unknown, ...args: unknown[]) => readonly unknown[]
  readonly afterRemote?: (result: unknown, ...args: unknown[]) => Effect.Effect<void>
  readonly afterRemoteFailure?: (...args: unknown[]) => void
}

const captured = vi.hoisted(() => new Map<string, CapturedOptions>())
const access = {
  expect: vi.fn(),
  settle: vi.fn(),
  discard: vi.fn(async () => undefined),
}

vi.mock('../typed-ipc', () => ({
  hostHandle: (channel: string, options: CapturedOptions = {}) => {
    captured.set(channel, options)
  },
}))

const { installSessionPopOutAccess } = await import('../../session-pop-out-access')
const { registerSessionDetailsHandlers } = await import('../session-details-handler')
const { registerSessionsHandlers } = await import('../sessions-handler')

const SESSION = SessionId('popped-out')
const OTHER = SessionId('other')

beforeEach(() => {
  captured.clear()
  access.expect.mockClear()
  access.settle.mockClear()
  access.discard.mockClear()
  // The pop-out's controller, as `index.ts` installs it once it is built.
  installSessionPopOutAccess({
    expectUserRemoval: access.expect,
    settleUserRemoval: access.settle,
    discardSession: access.discard,
    sessionDeleted: async () => undefined,
    focusSession: () => false,
    quitCancelled: () => undefined,
  })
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

    const answer = {
      deleted: [SESSION, OTHER],
      skipped: [],
      missing: [],
      failed: [],
      keptChatFolders: [],
    } satisfies ArchivedSessionsDeletionResult
    const after = options?.afterRemote?.(answer, [SESSION, OTHER])
    if (after) await Effect.runPromise(after)
    expect(access.discard.mock.calls).toEqual([
      [SESSION, 'delete'],
      [OTHER, 'delete'],
    ])
    options?.afterRemoteFailure?.([SESSION])
    expect(access.settle).toHaveBeenCalledExactlyOnceWith(SESSION, 'delete')
  })

  // Regression: the Host answers which Sessions it skipped, and their pop-outs closed anyway.
  it.each([
    [
      'Delete',
      'sessions:delete-archived-sessions',
      'delete',
      [SESSION, OTHER],
      {
        deleted: [SESSION],
        skipped: [OTHER],
        missing: [],
        failed: [],
        keptChatFolders: [],
      } satisfies ArchivedSessionsDeletionResult,
    ],
    [
      'Delete, failed',
      'sessions:delete-archived-sessions',
      'delete',
      [SESSION, OTHER],
      {
        deleted: [SESSION],
        skipped: [],
        missing: [],
        failed: [{ sessionId: OTHER, message: 'x' }],
        keptChatFolders: [],
      } satisfies ArchivedSessionsDeletionResult,
    ],
    [
      'Archive again',
      'sessions:set-archived-items',
      'archive',
      {
        archived: true,
        items: [
          { ref: { kind: 'session', sessionId: SESSION } },
          { ref: { kind: 'session', sessionId: OTHER } },
        ],
      },
      {
        changed: [{ ref: { kind: 'session', sessionId: SESSION }, archivedAt: null }],
        skipped: [{ kind: 'session', sessionId: OTHER }],
        failed: [],
      } satisfies ArchivedItemsChangeResult,
    ],
  ])(
    '%s closes only the pop-outs of Sessions the Host removed, and unmarks the rest',
    async (_name, channel, kind, request, answer) => {
      const options = captured.get(channel)
      options?.prepareRemoteArgs?.({}, request)

      const after = options?.afterRemote?.(answer, request)
      if (after) await Effect.runPromise(after)

      expect(access.discard.mock.calls).toEqual([[SESSION, kind]])
      expect(access.settle.mock.calls).toEqual([[OTHER, kind]])
    },
  )

  it.each([
    ['sessions:delete-archived-sessions', [SESSION], 'delete'],
    [
      'sessions:set-archived-items',
      { archived: true, items: [{ ref: { kind: 'session', sessionId: SESSION } }] },
      'archive',
    ],
  ] as const)(
    '%s closes no pop-out for an answer it cannot read, and logs it',
    async (channel, request, kind) => {
      // The real logger, read where it writes.
      const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
      const options = captured.get(channel)
      options?.prepareRemoteArgs?.({}, request)

      const after = options?.afterRemote?.(undefined, request)
      if (after) await Effect.runPromise(after)

      expect(access.discard).not.toHaveBeenCalled()
      expect(access.settle).toHaveBeenCalledExactlyOnceWith(SESSION, kind)
      expect(warn).toHaveBeenCalledExactlyOnceWith(
        expect.stringContaining('removal'),
        expect.objectContaining({ channel, issues: expect.arrayContaining([expect.any(String)]) }),
      )
      warn.mockRestore()
    },
  )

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
