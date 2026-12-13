import { EventEmitter } from 'node:events'
import type { BrowserPreviewOpenRequest } from '@shared/types/browser-preview-owner'
import { fromPartial } from '@total-typescript/shoehorn'
import type { BrowserWindow, WebContents } from 'electron'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const windowFromWebContents = vi.hoisted(() => vi.fn())

vi.mock('../../electron-window-policy', () => ({
  browserWindowFromWebContents: windowFromWebContents,
}))

import { RELOAD_CLAIM_GRACE_MS } from '../browser-preview-owner-page'
import { BrowserPreviewOwnerRegistry } from '../browser-preview-owner-registry'

function owner() {
  const senderEvents = new EventEmitter()
  const windowEvents = new EventEmitter()
  const send = vi.fn()
  const sender = fromPartial<WebContents>({
    id: Math.floor(Math.random() * 1_000_000),
    isDestroyed: () => false,
    on: senderEvents.on.bind(senderEvents),
    once: senderEvents.once.bind(senderEvents),
    removeListener: senderEvents.removeListener.bind(senderEvents),
    send,
  })
  const window = fromPartial<BrowserWindow>({
    isDestroyed: () => false,
    once: windowEvents.once.bind(windowEvents),
    removeListener: windowEvents.removeListener.bind(windowEvents),
  })
  return { send, sender, senderEvents, window, windowEvents }
}

function sentOpenRequest(send: ReturnType<typeof vi.fn>, index = 0) {
  const payload = send.mock.calls.filter(([channel]) => channel === 'browser-preview:open-request')[
    index
  ]?.[1]
  if (!payload) throw new Error('Expected a browser-preview open request.')
  return fromPartial<BrowserPreviewOpenRequest>(payload)
}

function acknowledgeSuccess(
  registry: BrowserPreviewOwnerRegistry,
  sender: WebContents,
  sent: BrowserPreviewOpenRequest,
) {
  registry.acknowledge(sender, {
    requestId: sent.requestId,
    generation: sent.generation,
    ownerKey: sent.ownerKey,
    previewId: sent.previewId,
    success: true,
  })
}

const request = {
  ownerKey: 'session-1',
  previewId: 'preview-1',
  profileId: 'default',
  url: 'https://example.com/',
  visible: true,
  activate: true,
} as const

describe('BrowserPreviewOwnerRegistry across a renderer reload', () => {
  beforeEach(() => {
    windowFromWebContents.mockReset()
    vi.useRealTimers()
  })

  // A reloaded page starts with no leases, so an owner it never claims again would stay
  // registered, with nobody holding it, until the window closed.
  const reload = (registered: ReturnType<typeof owner>) => {
    registered.senderEvents.emit('did-start-navigation', {
      isMainFrame: true,
      isSameDocument: false,
      url: 'openwaggle://app/sessions/session-1',
    })
    registered.senderEvents.emit('did-finish-load')
  }

  it('drops an owner the page does not claim again once the grace period ends', () => {
    vi.useFakeTimers()
    const registered = owner()
    windowFromWebContents.mockReturnValue(registered.window)
    const registry = new BrowserPreviewOwnerRegistry()
    registry.register('session-1', registered.sender)
    registry.register('session-2', registered.sender)

    reload(registered)
    registry.register('session-2', registered.sender)
    vi.advanceTimersByTime(RELOAD_CLAIM_GRACE_MS - 1)

    expect(registry.isRegistered('session-1')).toBe(true)

    vi.advanceTimersByTime(1)

    expect(registry.isRegistered('session-1')).toBe(false)
    expect(registry.isRegistered('session-2')).toBe(true)
  })

  it('keeps an owner claimed before the grace period ends, through a second reload', () => {
    vi.useFakeTimers()
    const registered = owner()
    windowFromWebContents.mockReturnValue(registered.window)
    const registry = new BrowserPreviewOwnerRegistry()
    registry.register('session-1', registered.sender)

    reload(registered)
    vi.advanceTimersByTime(RELOAD_CLAIM_GRACE_MS - 1)
    reload(registered)
    vi.advanceTimersByTime(RELOAD_CLAIM_GRACE_MS - 1)
    registry.register('session-1', registered.sender)
    vi.advanceTimersByTime(RELOAD_CLAIM_GRACE_MS * 2)

    expect(registry.isRegistered('session-1')).toBe(true)
  })

  it('keeps a claimed owner and its pending open through the grace period, then opens on it', async () => {
    vi.useFakeTimers()
    const registered = owner()
    windowFromWebContents.mockReturnValue(registered.window)
    const registry = new BrowserPreviewOwnerRegistry()
    registry.register(request.ownerKey, registered.sender)
    const pending = registry.requestOpen(request, { timeoutMs: RELOAD_CLAIM_GRACE_MS * 2 })

    // The reloaded page held this Session for its Run, did not show it, and claims it again.
    reload(registered)
    registry.register(request.ownerKey, registered.sender)
    vi.advanceTimersByTime(RELOAD_CLAIM_GRACE_MS + 1_000)

    expect(registry.isRegistered(request.ownerKey)).toBe(true)
    acknowledgeSuccess(registry, registered.sender, sentOpenRequest(registered.send))
    registry.notifyMaterialized(request.ownerKey, request.previewId, registered.sender)
    await expect(pending).resolves.toBeUndefined()

    const later = registry.requestOpen({ ...request, previewId: 'preview-2' })
    acknowledgeSuccess(registry, registered.sender, sentOpenRequest(registered.send, 1))
    registry.notifyMaterialized(request.ownerKey, 'preview-2', registered.sender)
    await expect(later).resolves.toBeUndefined()
  })

  it('registers an owner again when a slow page claims it after it was dropped', () => {
    vi.useFakeTimers()
    const registered = owner()
    windowFromWebContents.mockReturnValue(registered.window)
    const registry = new BrowserPreviewOwnerRegistry()
    registry.register('session-1', registered.sender)

    reload(registered)
    vi.advanceTimersByTime(RELOAD_CLAIM_GRACE_MS)
    expect(registry.isRegistered('session-1')).toBe(false)
    registry.register('session-1', registered.sender)

    expect(registry.isRegistered('session-1')).toBe(true)
    vi.advanceTimersByTime(RELOAD_CLAIM_GRACE_MS * 2)
    expect(registry.isRegistered('session-1')).toBe(true)
  })

  it('still drops everything on an untrusted navigation after a reload', () => {
    vi.useFakeTimers()
    const registered = owner()
    windowFromWebContents.mockReturnValue(registered.window)
    const registry = new BrowserPreviewOwnerRegistry()
    registry.register('session-1', registered.sender)
    registry.register('session-2', registered.sender)

    reload(registered)
    registry.register('session-2', registered.sender)
    registered.senderEvents.emit('did-start-navigation', {
      isMainFrame: true,
      isSameDocument: false,
      url: 'https://attacker.invalid/',
    })

    expect(registry.isRegistered('session-1')).toBe(false)
    expect(registry.isRegistered('session-2')).toBe(false)
  })

  it('still rejects the open request of an owner it drops', async () => {
    vi.useFakeTimers()
    const registered = owner()
    windowFromWebContents.mockReturnValue(registered.window)
    const registry = new BrowserPreviewOwnerRegistry()
    registry.register(request.ownerKey, registered.sender)
    // Longer than the grace period, so the timeout is not what ends the request.
    const opening = registry.requestOpen(request, { timeoutMs: RELOAD_CLAIM_GRACE_MS * 2 })
    const rejection = expect(opening).rejects.toThrow('unregistered')

    reload(registered)
    vi.advanceTimersByTime(RELOAD_CLAIM_GRACE_MS)

    await rejection
  })
})
