import { EventEmitter } from 'node:events'
import * as Effect from 'effect/Effect'
import { fromPartial } from '@total-typescript/shoehorn'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { RendererSurface } from '../../ports/desktop-shell/renderer-surfaces'
import { required } from '../../test-support/required'

/*
 * `session-control:adopt-follow-up-edit` through its handler. A window adopts a hold another window
 * handed over: valid, malformed, and a page that changed while the Host renewed it.
 */
const fakes = vi.hoisted(() => ({
  handlers: new Map<string, (event: unknown, ...args: unknown[]) => Promise<unknown>>(),
  pages: new Map<number, unknown>(),
  dispatch: vi.fn(),
  quitting: false,
}))

vi.mock('electron', () => ({
  ipcMain: {
    handle: (channel: string, handler: (event: unknown, ...args: unknown[]) => Promise<unknown>) =>
      fakes.handlers.set(channel, handler),
    on: vi.fn(),
  },
}))
vi.mock('../../gui-runtime', () => ({
  runGuiEffect: (effect: Effect.Effect<unknown, unknown>) => Effect.runPromise(effect),
  runGuiEffectExit: (effect: Effect.Effect<unknown, unknown>) => Effect.runPromiseExit(effect),
  isGuiRuntimeDisposed: () => fakes.quitting,
}))
vi.mock('../../application/gui-session-command', () => ({
  dispatchGuiSessionCommand: (input: unknown) => Effect.promise(async () => fakes.dispatch(input)),
}))
vi.mock('../../desktop-shell/renderer-surfaces', () => ({
  rendererSurfaces: { fromId: (id: number) => fakes.pages.get(id) ?? null },
}))
vi.mock('../../desktop-shell/system-integration', () => ({
  systemIntegration: { onResume: vi.fn() },
}))

const {
  parkFollowUpEditHolds,
  registerSessionControlHandlers,
  releaseParkedFollowUpEditHolds,
  windowPageCheck,
} = await import('../session-control-handler')
registerSessionControlHandlers()

const HOLD = { sessionId: 'session-1', followUpId: 'follow-up-1', holdId: 'hold-1' }
const RENEWED = {
  contract: 'local-ui-v1',
  response: { effect: 'follow-up-edit-hold-renewed' },
}

function page(id: number) {
  const contents = Object.assign(new EventEmitter(), { id, isDestroyed: () => false })
  fakes.pages.set(id, contents)
  return contents
}

function adopt(contents: { readonly id: number }, hold: unknown) {
  const handler = required(
    fakes.handlers.get('session-control:adopt-follow-up-edit'),
    'adopt-follow-up-edit handler',
  )
  return handler({ sender: fromPartial<RendererSurface>(contents) }, hold)
}

function renewals() {
  return fakes.dispatch.mock.calls.filter(([input]) =>
    JSON.stringify(input).includes('renew-follow-up-edit-hold'),
  )
}

beforeEach(() => {
  fakes.quitting = false
  fakes.pages.clear()
  fakes.dispatch.mockReset().mockResolvedValue(RENEWED)
})

describe('a window adopts a handed-over Follow-up edit hold', () => {
  it('renews it with the Host and keeps it, released when the window closes', async () => {
    const contents = page(11)

    await expect(adopt(contents, HOLD)).resolves.toBe(true)
    expect(renewals()).toHaveLength(1)

    contents.emit('destroyed')
    await vi.waitFor(() =>
      expect(JSON.stringify(fakes.dispatch.mock.calls.at(-1))).toContain('queue-edit-cancel'),
    )
  })

  it.each([
    ['no hold id', { sessionId: 'session-1', followUpId: 'follow-up-1' }],
    ['an unknown key', { ...HOLD, extra: true }],
    ['an id past its bound', { ...HOLD, holdId: 'h'.repeat(10_000) }],
    ['not an object', 'hold-1'],
  ])('refuses %s, and asks the Host nothing', async (_case, hold) => {
    const contents = page(12)

    await expect(adopt(contents, hold)).rejects.toBeDefined()
    expect(fakes.dispatch).not.toHaveBeenCalled()
  })

  it('does not keep it for a page that loaded again while the Host renewed it', async () => {
    const contents = page(13)
    let renewed: (value: unknown) => void = () => undefined
    fakes.dispatch.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          renewed = resolve
        }),
    )

    const adopting = adopt(contents, HOLD)
    await vi.waitFor(() => expect(renewals()).toHaveLength(1))
    contents.emit('did-navigate')
    renewed(RENEWED)

    await expect(adopting).resolves.toBe(false)
    // Not this page's: its close releases nothing.
    contents.emit('destroyed')
    await new Promise((resolve) => setTimeout(resolve, 0))
    expect(fakes.dispatch).toHaveBeenCalledTimes(1)
  })

  // A closed pop-out's two edits are parked; one gave way to the main window's own as the Session
  // popped out again, and only that one ends.
  it('ends one parked hold by itself, the Session’s others still parked', async () => {
    const contents = page(15)
    const other = { ...HOLD, followUpId: 'follow-up-2', holdId: 'hold-2' }
    await adopt(contents, HOLD)
    await adopt(contents, other)
    parkFollowUpEditHolds(contents.id)
    fakes.dispatch.mockClear()

    releaseParkedFollowUpEditHolds(HOLD.sessionId, other.holdId)

    await vi.waitFor(() => expect(fakes.dispatch).toHaveBeenCalledOnce())
    const released = JSON.stringify(fakes.dispatch.mock.calls[0])
    expect([released.includes('queue-edit-cancel'), released.includes(HOLD.holdId)]).toEqual([
      true,
      false,
    ])
    releaseParkedFollowUpEditHolds(HOLD.sessionId)
    await vi.waitFor(() => expect(fakes.dispatch).toHaveBeenCalledTimes(2))
  })

  it('answers false when the Host no longer has the hold', async () => {
    const contents = page(14)
    fakes.dispatch.mockResolvedValueOnce({
      contract: 'local-ui-v1',
      response: { effect: 'rejected' },
    })

    await expect(adopt(contents, HOLD)).resolves.toBe(false)
  })
})

// The leases ask the GUI runtime whether the app is quitting.
it('releases nothing when a window closes after the GUI runtime is disposed', async () => {
  const contents = page(15)
  await expect(adopt(contents, HOLD)).resolves.toBe(true)

  fakes.quitting = true
  contents.emit('destroyed')
  await new Promise((resolve) => setTimeout(resolve, 0))

  expect(JSON.stringify(fakes.dispatch.mock.calls)).not.toContain('queue-edit-cancel')
})

// The page check given to a hand-over of returned drafts.
it('checks a page until its window loads another, or is gone', () => {
  const reloaded = page(16)
  const closed = page(17)
  const reloadedCheck = windowPageCheck(reloaded.id)
  const closedCheck = windowPageCheck(closed.id)
  expect([reloadedCheck(), closedCheck()]).toEqual([true, true])

  reloaded.emit('did-navigate')
  closed.emit('destroyed')

  expect([reloadedCheck(), closedCheck()]).toEqual([false, false])
  expect(windowPageCheck(reloaded.id)()).toBe(true)
  expect(windowPageCheck(404)()).toBe(false)
})
