import type { ClientOpenUrlRequest } from '@shared/types/session-host-event'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const { broadcastToWindowsMock, openExternalMock } = vi.hoisted(() => ({
  broadcastToWindowsMock: vi.fn(),
  openExternalMock: vi.fn(async (_url: string) => undefined),
}))

vi.mock('../../utils/broadcast', () => ({ broadcastToWindows: broadcastToWindowsMock }))
vi.mock('../../desktop-ui', () => ({ openExternal: openExternalMock }))

import {
  ClientRequestHandler,
  relaySessionlessMachineEvent,
  routeGitOperationProgress,
} from '../session-host-sessionless-relay'

const NOW = 1_000_000

function openUrl(overrides: Partial<ClientOpenUrlRequest> = {}) {
  const request: ClientOpenUrlRequest = {
    requestId: 'request-1',
    kind: 'open-url',
    url: 'https://auth.example.com/sign-in',
    purpose: 'provider-sign-in',
    expiresAt: NOW + 60_000,
    ...overrides,
  }
  return request
}

describe('Session Host sessionless machine events', () => {
  beforeEach(() => {
    broadcastToWindowsMock.mockReset()
    openExternalMock.mockClear()
  })

  // The event hub replays recent events when the window subscribes again.
  it('opens a client request once, even when a resubscribe replays it', () => {
    const open = vi.fn(async (_url: string) => undefined)
    const handler = new ClientRequestHandler(open)

    expect(handler.handle(openUrl(), NOW)).toBe(true)
    expect(handler.handle(openUrl(), NOW)).toBe(false)
    expect(open).toHaveBeenCalledOnce()
    expect(open).toHaveBeenCalledWith('https://auth.example.com/sign-in')
  })

  it('ignores an expired request and a URL outside https and loopback http', () => {
    const open = vi.fn(async (_url: string) => undefined)
    const handler = new ClientRequestHandler(open)

    expect(handler.handle(openUrl({ requestId: 'old', expiresAt: NOW }), NOW)).toBe(false)
    expect(handler.handle(openUrl({ requestId: 'file', url: 'file:///etc/passwd' }), NOW)).toBe(
      false,
    )
    expect(
      handler.handle(openUrl({ requestId: 'plain', url: 'http://example.com/callback' }), NOW),
    ).toBe(false)
    expect(
      handler.handle(openUrl({ requestId: 'loopback', url: 'http://127.0.0.1:1455/auth' }), NOW),
    ).toBe(true)
    expect(open).toHaveBeenCalledOnce()
  })

  it('forgets the oldest of more than 64 request ids', () => {
    const open = vi.fn(async (_url: string) => undefined)
    const handler = new ClientRequestHandler(open)

    for (let index = 0; index <= 64; index += 1) {
      handler.handle(openUrl({ requestId: `request-${index}` }), NOW)
    }
    expect(handler.handle(openUrl({ requestId: 'request-64' }), NOW)).toBe(false)
    expect(handler.handle(openUrl({ requestId: 'request-0' }), NOW)).toBe(true)
  })

  it('relays a client request to the desktop browser policy', () => {
    expect(
      relaySessionlessMachineEvent({
        kind: 'client-request',
        request: openUrl({ requestId: 'relayed', expiresAt: Date.now() + 60_000 }),
      }),
    ).toBe(true)
    expect(openExternalMock).toHaveBeenCalledWith('https://auth.example.com/sign-in')
    expect(broadcastToWindowsMock).not.toHaveBeenCalled()
  })

  it('relays provider sign-in status to every window on its existing channel', () => {
    expect(
      relaySessionlessMachineEvent({
        kind: 'provider-sign-in-status',
        status: { type: 'success' },
      }),
    ).toBe(true)
    expect(broadcastToWindowsMock).toHaveBeenCalledWith('auth:oauth-status', { type: 'success' })
  })

  it('relays git progress only to the window that started the operation', () => {
    const deliver = vi.fn()
    const stop = routeGitOperationProgress('operation-1', deliver)
    const progress = { phase: 'commit', label: 'Committing', index: 0, total: 2 } as const

    relaySessionlessMachineEvent({
      kind: 'git-operation-progress',
      operationId: 'operation-1',
      workingPath: '/project',
      progress,
    })
    relaySessionlessMachineEvent({
      kind: 'git-operation-progress',
      operationId: 'operation-2',
      workingPath: '/project',
      progress,
    })
    stop()
    relaySessionlessMachineEvent({
      kind: 'git-operation-progress',
      operationId: 'operation-1',
      workingPath: '/project',
      progress,
    })

    expect(deliver).toHaveBeenCalledOnce()
    expect(deliver).toHaveBeenCalledWith({
      operationId: 'operation-1',
      workingPath: '/project',
      progress,
    })
    expect(broadcastToWindowsMock).not.toHaveBeenCalled()
  })

  it('leaves every other event to the Session Host stream', () => {
    expect(
      relaySessionlessMachineEvent({
        kind: 'session-list-changed',
        sessionId: 'session-1',
        change: 'updated',
      }),
    ).toBe(false)
  })
})
