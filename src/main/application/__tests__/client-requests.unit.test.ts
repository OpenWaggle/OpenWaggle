import type { SessionHostEventPayload } from '@shared/types/session-host-event'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { installSessionHostEventPublisher } from '../../session-host/session-host-events'
import {
  CLIENT_REQUEST_TTL_MS,
  ClientRequestUrlRefusedError,
  requestClientAction,
} from '../client-requests'
import { acquireDesktopAppPresence } from '../desktop-notifications/desktop-app-presence'

describe('requestClientAction', () => {
  const published: SessionHostEventPayload[] = []
  let uninstall: () => void = () => undefined
  let releasePresence: (() => void) | null = null

  beforeEach(() => {
    published.length = 0
    uninstall = installSessionHostEventPublisher((payload) => published.push(payload))
  })

  afterEach(() => {
    releasePresence?.()
    releasePresence = null
    uninstall()
  })

  it('asks the connected desktop app to open a sign-in page', () => {
    releasePresence = acquireDesktopAppPresence()

    expect(
      requestClientAction(
        { kind: 'open-url', url: 'https://auth.example.com/sign-in', purpose: 'mcp-sign-in' },
        { now: 1_000 },
      ),
    ).toBe('sent')
    expect(published).toEqual([
      {
        kind: 'client-request',
        request: {
          requestId: expect.any(String),
          kind: 'open-url',
          url: 'https://auth.example.com/sign-in',
          purpose: 'mcp-sign-in',
          expiresAt: 1_000 + CLIENT_REQUEST_TTL_MS,
        },
      },
    ])
  })

  // A desktop app that connects later would otherwise open a stale page.
  it('publishes nothing when no desktop app is connected', () => {
    expect(
      requestClientAction({
        kind: 'open-url',
        url: 'https://auth.example.com/sign-in',
        purpose: 'provider-sign-in',
      }),
    ).toBe('no-client')
    expect(published).toEqual([])
  })

  it('refuses a URL outside https and loopback http at the producer', () => {
    releasePresence = acquireDesktopAppPresence()
    for (const url of ['file:///etc/passwd', 'http://example.com/', 'javascript:alert(1)']) {
      expect(() => requestClientAction({ kind: 'open-url', url, purpose: 'mcp-sign-in' })).toThrow(
        ClientRequestUrlRefusedError,
      )
    }
    expect(published).toEqual([])
  })
})
