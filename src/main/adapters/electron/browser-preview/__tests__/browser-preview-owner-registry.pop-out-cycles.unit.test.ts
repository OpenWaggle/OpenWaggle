import { EventEmitter } from 'node:events'
import { fromPartial } from '@total-typescript/shoehorn'
import type { BrowserWindow, WebContents } from 'electron'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const windowFromWebContents = vi.hoisted(() => vi.fn())

vi.mock('../../electron-window-policy', () => ({
  browserWindowFromWebContents: windowFromWebContents,
}))

import { BrowserPreviewOwnerRegistry } from '../browser-preview-owner-registry'

/*
 * After more than ten pop-outs in one process, Node warned of 11 `closed`, `destroyed`,
 * `did-start-navigation` and `render-process-gone` listeners. Those are the four the registry added
 * for every owner: the main window keeps a popped-out Session an owner
 * (`usePoppedOutSessionBrowserOwner`), and keeps it after the pop-out closes while the Session has
 * a Run going or Browser tabs (`browser-preview-owner-leases.ts`).
 */
const CYCLES = 15
const PAGE_EVENTS = ['destroyed', 'render-process-gone', 'did-start-navigation'] as const

/** A renderer page and its window, with the listeners Electron objects would hold. */
function page() {
  const senderEvents = new EventEmitter()
  const windowEvents = new EventEmitter()
  const sender = fromPartial<WebContents>({
    id: Math.floor(Math.random() * 1_000_000),
    isDestroyed: () => false,
    on: senderEvents.on.bind(senderEvents),
    once: senderEvents.once.bind(senderEvents),
    removeListener: senderEvents.removeListener.bind(senderEvents),
    send: vi.fn(),
  })
  const window = fromPartial<BrowserWindow>({
    isDestroyed: () => false,
    once: windowEvents.once.bind(windowEvents),
    removeListener: windowEvents.removeListener.bind(windowEvents),
  })
  return { sender, senderEvents, window, windowEvents }
}

type Page = ReturnType<typeof page>

function listenerCounts(target: Page) {
  return {
    ...Object.fromEntries(
      PAGE_EVENTS.map((event) => [event, target.senderEvents.listenerCount(event)]),
    ),
    closed: target.windowEvents.listenerCount('closed'),
  }
}

/** Pop the Session out and close its pop-out; the main window holds the owner meanwhile. */
function popOutCycle(
  registry: BrowserPreviewOwnerRegistry,
  mainWindow: Page,
  sessionId: string,
  release: boolean,
) {
  const popOut = page()
  registry.register(sessionId, mainWindow.sender)
  popOut.windowEvents.emit('closed')
  popOut.senderEvents.emit('destroyed')
  if (release) registry.unregister(sessionId, mainWindow.sender)
}

describe('BrowserPreviewOwnerRegistry across pop-outs', () => {
  let mainWindow: Page

  beforeEach(() => {
    mainWindow = page()
    windowFromWebContents.mockReset()
    windowFromWebContents.mockReturnValue(mainWindow.window)
  })

  it('keeps the listeners on the main window flat over 15 pop-outs whose Sessions it keeps', () => {
    const registry = new BrowserPreviewOwnerRegistry()
    registry.register('main-session', mainWindow.sender)
    const before = listenerCounts(mainWindow)

    const sessions = Array.from({ length: CYCLES }, (_, index) => `running-${String(index)}`)
    for (const sessionId of sessions) {
      popOutCycle(registry, mainWindow, sessionId, false)
      expect(listenerCounts(mainWindow), sessionId).toEqual(before)
    }

    expect(before).toEqual({
      destroyed: 1,
      'render-process-gone': 1,
      'did-start-navigation': 1,
      closed: 1,
    })
    expect(sessions.every((sessionId) => registry.isRegistered(sessionId))).toBe(true)
  })

  it('keeps them flat over 15 pop-outs of idle Sessions, and drops them with the last owner', () => {
    const registry = new BrowserPreviewOwnerRegistry()
    registry.register('main-session', mainWindow.sender)
    const before = listenerCounts(mainWindow)

    for (let index = 0; index < CYCLES; index += 1) {
      popOutCycle(registry, mainWindow, `idle-${String(index)}`, true)
      expect(listenerCounts(mainWindow)).toEqual(before)
    }

    registry.unregister('main-session', mainWindow.sender)
    expect(listenerCounts(mainWindow)).toEqual({
      destroyed: 0,
      'render-process-gone': 0,
      'did-start-navigation': 0,
      closed: 0,
    })
  })

  it('ends every owner of a page when the page goes, with its one set of listeners', () => {
    const registry = new BrowserPreviewOwnerRegistry()
    const sessions = ['main-session', 'running-1', 'running-2']
    for (const sessionId of sessions) registry.register(sessionId, mainWindow.sender)

    mainWindow.windowEvents.emit('closed')

    expect(sessions.filter((sessionId) => registry.isRegistered(sessionId))).toEqual([])
    expect(listenerCounts(mainWindow)).toEqual({
      destroyed: 0,
      'render-process-gone': 0,
      'did-start-navigation': 0,
      closed: 0,
    })
    registry.register('main-session', mainWindow.sender)
    expect(registry.isRegistered('main-session')).toBe(true)
  })

  it('ends every owner of a page that crashes or leaves the app', () => {
    for (const [event, details] of [
      ['render-process-gone', undefined],
      ['destroyed', undefined],
      [
        'did-start-navigation',
        { isMainFrame: true, isSameDocument: false, url: 'https://attacker.invalid/' },
      ],
    ] as const) {
      const registry = new BrowserPreviewOwnerRegistry()
      registry.register('main-session', mainWindow.sender)
      registry.register('running-1', mainWindow.sender)

      mainWindow.senderEvents.emit(event, details)

      expect(registry.isRegistered('main-session'), event).toBe(false)
      expect(registry.isRegistered('running-1'), event).toBe(false)
      expect(mainWindow.windowEvents.listenerCount('closed'), event).toBe(0)
    }
  })
})
