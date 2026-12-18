import type { SessionHostEventPayload } from '@shared/types/session-host-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const { openExternal } = vi.hoisted(() => ({
  openExternal: vi.fn(async (_url: string) => undefined),
}))

vi.mock('../../host-shell/desktop-ui', () => ({ openExternal }))

import { acquireDesktopAppPresence } from '../../application/desktop-notifications/desktop-app-presence'
import { openHostBrowserPage } from '../host-browser-page'
import { installSessionHostEventPublisher } from '../session-host-events'

const SIGN_IN_PAGE = 'https://auth.example.com/authorize?state=s'

let published: SessionHostEventPayload[] = []
let releasePublisher = () => {}
let releasePresence: (() => void) | null = null

beforeEach(() => {
  published = []
  openExternal.mockClear()
  releasePublisher = installSessionHostEventPublisher((payload) => published.push(payload))
})

afterEach(() => {
  releasePublisher()
  releasePresence?.()
  releasePresence = null
})

// ADR 0079: the Host asks a connected desktop app to open a page instead of opening it itself.
describe('a page the Session Host needs opened', () => {
  it('goes to the connected desktop app as one client request', async () => {
    releasePresence = acquireDesktopAppPresence()

    await expect(openHostBrowserPage(SIGN_IN_PAGE, 'mcp-sign-in')).resolves.toBe('client')

    expect(openExternal).not.toHaveBeenCalled()
    expect(published).toEqual([
      {
        kind: 'client-request',
        request: expect.objectContaining({ url: SIGN_IN_PAGE, purpose: 'mcp-sign-in' }),
      },
    ])
  })

  // A Scheduled task's Run signs in to an MCP server with no app open; PR 2 prints the link.
  it('opens in the Host itself when no desktop app is connected', async () => {
    await expect(openHostBrowserPage(SIGN_IN_PAGE, 'mcp-sign-in')).resolves.toBe('host')

    expect(openExternal).toHaveBeenCalledWith(SIGN_IN_PAGE)
    expect(published).toEqual([])
  })

  it('opens a loopback page a client may not be asked for in the Host, as before', async () => {
    releasePresence = acquireDesktopAppPresence()

    await expect(openHostBrowserPage('http://[::1]:8080/callback', 'mcp-sign-in')).resolves.toBe(
      'host',
    )

    expect(published).toEqual([])
  })
})
