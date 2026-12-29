import { EventEmitter } from 'node:events'
import { fromPartial } from '@total-typescript/shoehorn'
import type { WebContents } from 'electron'
import { beforeEach, describe, expect, it, vi } from 'vitest'

interface FakeFrame {
  readonly processId: number
  readonly frameToken: string
  url: string
  parent: FakeFrame | null
}

const { frames, resolve } = vi.hoisted(() => ({
  frames: new Map<string, unknown>(),
  resolve: vi.fn(),
}))

vi.mock('electron', () => ({
  webFrameMain: {
    fromId: (processId: number, routingId: number) => frames.get(`${processId}:${routingId}`),
  },
}))
vi.mock('../../../session-resource-protocol', () => ({
  shouldBlockSessionResourceRequest: () => false,
}))
vi.mock('../../../platform/dns-lookup', () => ({ resolveHostname: resolve }))

import { installInlineVisualizationNavigationGuard } from '../electron-embedded-frame-guard'

type RequestListener = (details: unknown, callback: (response: { cancel: boolean }) => void) => void

const APP_URL = 'openwaggle://app/index.html'
const VISUALIZATION_URL = 'openwaggle-visualization://frame-12345678/document'

function guardedWebContents(appUrl = APP_URL) {
  const events = new EventEmitter()
  const mainFrame: { framesInSubtree: FakeFrame[] } = { framesInSubtree: [] }
  const onBeforeRequest = vi.fn<(listener: RequestListener) => void>()
  installInlineVisualizationNavigationGuard(
    fromPartial<WebContents>({
      on: (event: string, listener: (...args: unknown[]) => void) => {
        events.on(event, listener)
        return fromPartial<WebContents>({})
      },
      mainFrame: fromPartial(mainFrame),
      isDestroyed: () => false,
      getURL: () => appUrl,
      session: fromPartial({ webRequest: { onBeforeRequest } }),
    }),
  )
  const listener = onBeforeRequest.mock.calls[0]?.[0]
  if (!listener) throw new Error('Expected the guard to install a request listener.')
  return { events, mainFrame, onBeforeRequest, listener }
}

function frame(token: string, url: string, parent: FakeFrame | null) {
  return { processId: 7, frameToken: token, url, parent }
}

/** Runs one request through the listener and returns whether it was cancelled. */
async function cancelled(
  listener: RequestListener,
  input: {
    readonly url: string
    readonly frame?: FakeFrame | null
    readonly resourceType?: string
  },
) {
  return new Promise<boolean>((done) => {
    listener(
      {
        url: input.url,
        resourceType: input.resourceType ?? 'xhr',
        webContentsId: 1,
        frame: input.frame ?? undefined,
      },
      (response) => done(response.cancel),
    )
  })
}

beforeEach(() => {
  frames.clear()
  resolve.mockReset()
  resolve.mockImplementation(async (hostname: string) => {
    const table: Record<string, string[]> = {
      'cdn.example.com': ['93.184.216.34'],
      'intranet.example.com': ['10.1.2.3'],
    }
    const addresses = table[hostname]
    if (!addresses) return []
    return addresses.map((address) => ({ address, family: 4 }))
  })
})

describe('the request guard for inline visualizations', () => {
  it('installs one request listener for the session', () => {
    const { onBeforeRequest } = guardedWebContents()

    expect(onBeforeRequest).toHaveBeenCalledTimes(1)
  })

  it('lets a visualization reach the public web', async () => {
    const { listener } = guardedWebContents()
    const visualization = frame('v', VISUALIZATION_URL, frame('m', APP_URL, null))

    expect(
      await cancelled(listener, { url: 'https://cdn.example.com/d3.js', frame: visualization }),
    ).toBe(false)
    expect(
      await cancelled(listener, { url: 'https://8.8.8.8/data.json', frame: visualization }),
    ).toBe(false)
    expect(
      await cancelled(listener, { url: 'wss://cdn.example.com/live', frame: visualization }),
    ).toBe(false)
  })

  it('refuses a visualization request to the local network', async () => {
    const { listener } = guardedWebContents()
    const visualization = frame('v', VISUALIZATION_URL, frame('m', APP_URL, null))

    for (const url of [
      'https://localhost:3000/',
      'http://127.0.0.1:8123/status',
      'https://[::1]/',
      'https://192.168.0.1/',
      'https://intranet.example.com/secrets',
      'https://unknown.example.com/',
    ]) {
      expect(await cancelled(listener, { url, frame: visualization }), url).toBe(true)
    }
  })

  it('refuses the same requests from a frame nested inside a visualization', async () => {
    const { listener } = guardedWebContents()
    const visualization = frame('v', VISUALIZATION_URL, frame('m', APP_URL, null))
    const embed = frame('e', 'https://player.example.com/embed', visualization)
    const deeper = frame('d', 'https://ads.example.com/', embed)

    for (const nested of [embed, deeper]) {
      expect(await cancelled(listener, { url: 'http://localhost:9222/json', frame: nested })).toBe(
        true,
      )
      expect(
        await cancelled(listener, { url: 'https://intranet.example.com/', frame: nested }),
      ).toBe(true)
      expect(
        await cancelled(listener, { url: 'https://cdn.example.com/x.js', frame: nested }),
      ).toBe(false)
    }
  })

  it('finds a visualization frame by what the window tracked, even while its URL is blank', async () => {
    const { listener, events, mainFrame } = guardedWebContents()
    const visualization = frame('t', VISUALIZATION_URL, frame('m', APP_URL, null))
    frames.set('7:t', visualization)
    mainFrame.framesInSubtree = [visualization]
    events.emit('did-frame-navigate', {}, VISUALIZATION_URL, 200, 'OK', false, 7, 't')
    visualization.url = 'about:blank'
    const embed = frame('e', '', visualization)

    expect(await cancelled(listener, { url: 'https://localhost/', frame: embed })).toBe(true)
  })

  it('leaves the app and other frames alone', async () => {
    const { listener } = guardedWebContents()
    const app = frame('m', APP_URL, null)
    const extension = frame('x', 'openwaggle-extension-frame://frame/index.html', app)

    expect(await cancelled(listener, { url: 'http://localhost:5173/', frame: app })).toBe(false)
    expect(await cancelled(listener, { url: 'https://localhost/', frame: extension })).toBe(false)
    expect(await cancelled(listener, { url: 'http://127.0.0.1:1/' })).toBe(false)
    expect(resolve).not.toHaveBeenCalled()
  })

  describe('a request that no frame is attributed to', () => {
    function registerVisualization(harness: ReturnType<typeof guardedWebContents>) {
      const visualization = frame('t', VISUALIZATION_URL, frame('m', APP_URL, null))
      frames.set('7:t', visualization)
      harness.mainFrame.framesInSubtree = [visualization]
      harness.events.emit('did-frame-navigate', {}, VISUALIZATION_URL, 200, 'OK', false, 7, 't')
    }

    it.each([
      ['null', null],
      ['undefined', undefined],
    ])(
      'is refused when it reaches the local network and its frame is %s',
      async (_name, noFrame) => {
        const harness = guardedWebContents()
        registerVisualization(harness)

        for (const url of [
          'https://127.0.0.1:9/',
          'http://localhost:9222/json',
          'https://intranet.example.com/',
        ]) {
          const details = { url, resourceType: 'xhr', webContentsId: 1, frame: noFrame }
          const refused = await new Promise<boolean>((done) => {
            harness.listener(details, (response) => done(response.cancel))
          })
          expect(refused, url).toBe(true)
        }
      },
    )

    it('reaches the public web while the window shows a visualization', async () => {
      const harness = guardedWebContents()
      registerVisualization(harness)

      expect(await cancelled(harness.listener, { url: 'https://cdn.example.com/w.js' })).toBe(false)
      expect(await cancelled(harness.listener, { url: 'data:text/plain,x' })).toBe(false)
    })

    it('reaches the app document origin', async () => {
      const harness = guardedWebContents('openwaggle://app/index.html')
      registerVisualization(harness)

      expect(await cancelled(harness.listener, { url: 'openwaggle://app/assets/index.js' })).toBe(
        false,
      )
    })

    it('reaches the dev server and its HMR socket, and no other local port', async () => {
      const harness = guardedWebContents('http://localhost:5173/')
      registerVisualization(harness)

      expect(await cancelled(harness.listener, { url: 'http://localhost:5173/src/main.tsx' })).toBe(
        false,
      )
      expect(await cancelled(harness.listener, { url: 'ws://localhost:5173/?token=abc' })).toBe(
        false,
      )
      expect(await cancelled(harness.listener, { url: 'http://localhost:9222/json' })).toBe(true)
      expect(await cancelled(harness.listener, { url: 'http://127.0.0.1:5173/' })).toBe(true)
      expect(await cancelled(harness.listener, { url: 'https://localhost:5173/' })).toBe(true)
    })
  })

  it('does not look at visualization host assets or data and blob URLs', async () => {
    const { listener } = guardedWebContents()
    const visualization = frame('v', VISUALIZATION_URL, frame('m', APP_URL, null))

    for (const url of [
      'openwaggle-visualization://assets/host-runtime-0123456789abcdef.js',
      'data:image/png;base64,AAAA',
      'blob:openwaggle-visualization://frame-12345678/1234',
    ]) {
      expect(await cancelled(listener, { url, frame: visualization }), url).toBe(false)
    }
  })

  it('still refuses a visualization that replaces itself with a plain-http document', async () => {
    const { listener } = guardedWebContents()
    const visualization = frame('v', VISUALIZATION_URL, frame('m', APP_URL, null))

    expect(
      await cancelled(listener, {
        url: 'http://cdn.example.com/',
        frame: visualization,
        resourceType: 'subFrame',
      }),
    ).toBe(true)
    expect(
      await cancelled(listener, {
        url: 'https://cdn.example.com/embed',
        frame: visualization,
        resourceType: 'subFrame',
      }),
    ).toBe(false)
  })
})
