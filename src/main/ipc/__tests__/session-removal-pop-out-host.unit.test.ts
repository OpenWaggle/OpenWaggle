import { SessionId } from '@shared/types/brand'
import * as Effect from 'effect/Effect'
import { fromPartial } from '@total-typescript/shoehorn'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { RendererSurface } from '../../ports/desktop-shell/renderer-surfaces'
import type { PopOutCloseReason } from '../../session-pop-out-window'
import { required } from '../../test-support/required'

/*
 * The user's archive and delete through the real `hostHandle`, the real access and the controller's
 * removal channels. The Host's `deleted` event may come before its answer; a refused call settles
 * the mark.
 */
const fakes = vi.hoisted(() => ({
  handlers: new Map<string, (event: unknown, ...args: unknown[]) => Promise<unknown>>(),
  host: vi.fn<(channel: string, args: readonly unknown[]) => Promise<unknown>>(),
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
}))
vi.mock('../../application/gui-session-command-router', () => ({
  invokeConfiguredHostUiRaw: (channel: string, args: readonly unknown[]) =>
    fakes.host(channel, args),
}))
vi.mock('../session-catalog-handler', () => ({ registerSessionCatalogHandlers: () => undefined }))

const { closeDeletedSessionPopOut, installSessionPopOutAccess } =
  await import('../../session-pop-out-access')
const { sessionRemovalChannels } = await import('../../session-pop-out-removal')
const { registerSessionDetailsHandlers } = await import('../session-details-handler')
const { registerSessionsHandlers } = await import('../sessions-handler')
registerSessionDetailsHandlers()
registerSessionsHandlers()

const POPPED_OUT = SessionId('popped-out')
const DESKTOP_UNAVAILABLE = 'An attached OpenWaggle desktop is required for this operation.'
const closed: { sessionId: SessionId; reason: PopOutCloseReason }[] = []
const released: SessionId[] = []

function install() {
  const removal = sessionRemovalChannels(
    async (sessionId, reason) => {
      closed.push({ sessionId, reason })
      return { sessionId: null }
    },
    (sessionId) => released.push(sessionId),
  )
  installSessionPopOutAccess({
    ...removal,
    focusSession: () => false,
    quitCancelled: () => undefined,
  })
}

function invoke(channel: string, ...args: unknown[]) {
  const handler = required(fakes.handlers.get(channel), `handler for ${channel}`)
  return handler({ sender: fromPartial<RendererSurface>({ id: 1 }) }, ...args)
}

beforeEach(() => {
  closed.length = 0
  released.length = 0
  fakes.host.mockReset()
  install()
})

describe('the user removes the popped-out Session from a window', () => {
  it.each(['sessions:delete', 'sessions:archive'])(
    '%s drops its drafts, also when the Host says it was deleted before it answers',
    async (channel) => {
      fakes.host.mockImplementation(async () => {
        // The Host's `deleted` event, sent before its answer.
        if (channel === 'sessions:delete') closeDeletedSessionPopOut(POPPED_OUT)
        return { handled: true, result: undefined }
      })

      await invoke(channel, POPPED_OUT)

      await vi.waitFor(() => expect(closed.length).toBeGreaterThan(0))
      expect(closed.every(({ reason }) => reason === 'discarded')).toBe(true)
      expect(released).toContain(POPPED_OUT)
    },
  )

  // Regression: a delete confirmed after a long native dialog failed with this error, and the
  // pop-out must still be open, with its drafts, as a Session not popped out keeps its row.
  it.each([
    ['sessions:delete', POPPED_OUT],
    ['sessions:archive', POPPED_OUT],
    ['sessions:delete-archived-sessions', [POPPED_OUT]],
    [
      'sessions:set-archived-items',
      { archived: true, items: [{ ref: { kind: 'session', sessionId: POPPED_OUT } }] },
    ],
  ])('%s refused by the Host leaves the pop-out open with its drafts', async (channel, request) => {
    fakes.host.mockRejectedValueOnce(new Error(DESKTOP_UNAVAILABLE))

    await expect(invoke(channel, request)).rejects.toThrow(DESKTOP_UNAVAILABLE)
    expect(closed).toEqual([])
    expect(released).toEqual([])

    closeDeletedSessionPopOut(POPPED_OUT)
    await vi.waitFor(() =>
      expect(closed).toEqual([{ sessionId: POPPED_OUT, reason: 'session-gone' }]),
    )
  })
})
