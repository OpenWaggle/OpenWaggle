import { fromPartial } from '@total-typescript/shoehorn'
import type {
  APIResponse,
  BrowserContext,
  Page,
  Request,
  Response,
  Route,
  WebSocketRoute,
} from 'playwright-core'
import { describe, expect, it, vi } from 'vitest'
import {
  baseStyleAsset,
  hostRuntimeUrl,
  lucideRuntimeUrl,
} from '../../../inline-visualization-frame-document'
import {
  CHECK_ASSETS_ORIGIN,
  CHECK_HOST_SCRIPT_URL,
  CHECK_PAGE_ORIGIN,
  checkFrameDocumentUrl,
  checkFrameOrigin,
} from '../visualization-check-host-page'
import { routeRequests, watchRequests } from '../visualization-check-requests'
import {
  checkContentSecurityPolicy,
  type CheckServedSite,
  serveCheckRequest,
} from '../visualization-check-routing'

const FRAME_ID = '0a1b2c3d-0000-4000-8000-000000000001'
const SITE: CheckServedSite = {
  frameId: FRAME_ID,
  appearance: 'dark',
  contents: '<div id="a">hello</div>',
  lucide: { body: 'window.lucide = {}', digest: 'abc123' },
}

describe('the requests a Visualization check serves itself', () => {
  it('serves the host page with the frame, theme and limits in its script tag', () => {
    const page = serveCheckRequest(SITE, `${CHECK_PAGE_ORIGIN}/`)
    expect(page?.status).toBe(200)
    expect(page?.body).toContain(CHECK_HOST_SCRIPT_URL)
    expect(page?.body).toContain('data-unresponsive-ms="10000"')
    expect(page?.body).toContain('color-scheme:dark')
    expect(page?.body).toContain(checkFrameDocumentUrl(FRAME_ID))
  })

  it('serves the check page script', () => {
    const script = serveCheckRequest(SITE, CHECK_HOST_SCRIPT_URL)
    const headers: Readonly<Record<string, string>> | undefined = script?.headers
    expect(headers?.['content-type']).toContain('javascript')
    expect(script?.body.length).toBeGreaterThan(100)
  })

  it('serves the frame document with the transcript frame document and its content policy', () => {
    const document = serveCheckRequest(SITE, checkFrameDocumentUrl(FRAME_ID))
    expect(document?.status).toBe(200)
    expect(document?.body).toContain('<div id="a">hello</div>')
    expect(document?.body).toContain(hostRuntimeUrl(CHECK_ASSETS_ORIGIN))
    const headers: Readonly<Record<string, string>> | undefined = document?.headers
    expect(headers?.['content-security-policy']).toBe(checkContentSecurityPolicy(FRAME_ID))
  })

  it("names the check's own origins where the app's policy names its scheme", () => {
    const policy = checkContentSecurityPolicy(FRAME_ID)
    expect(policy).toContain(CHECK_ASSETS_ORIGIN)
    expect(policy).toContain(checkFrameOrigin(FRAME_ID))
    expect(policy).toContain("default-src 'none'")
    expect(policy).not.toContain('openwaggle-visualization:')
  })

  it("serves the frame's base stylesheet and the shared runtime assets", () => {
    expect(serveCheckRequest(SITE, `${checkFrameOrigin(FRAME_ID)}/base.css`)?.body).toBe(
      baseStyleAsset().body,
    )
    expect(serveCheckRequest(SITE, hostRuntimeUrl(CHECK_ASSETS_ORIGIN))?.status).toBe(200)
    expect(serveCheckRequest(SITE, lucideRuntimeUrl(CHECK_ASSETS_ORIGIN, 'abc123'))?.body).toBe(
      'window.lucide = {}',
    )
  })

  it('answers 404 for an unknown file on its origins, and for another frame', () => {
    expect(serveCheckRequest(SITE, `${CHECK_PAGE_ORIGIN}/other`)?.status).toBe(404)
    expect(serveCheckRequest(SITE, `${checkFrameOrigin(FRAME_ID)}/document?x=1`)?.status).toBe(404)
    expect(serveCheckRequest(SITE, `${CHECK_ASSETS_ORIGIN}/nope.js`)?.status).toBe(404)
    expect(serveCheckRequest(SITE, `${checkFrameOrigin('other')}/document`)?.status).toBe(404)
  })

  it('leaves the public web to the network', () => {
    expect(serveCheckRequest(SITE, 'https://cdn.jsdelivr.net/npm/d3@7')).toBeNull()
  })
})

function fakeContext(onFetch?: (url: string) => Promise<APIResponse>) {
  let httpHandler: ((route: Route) => Promise<void> | void) | undefined
  let wsHandler: ((ws: WebSocketRoute) => Promise<void> | void) | undefined
  const context = fromPartial<BrowserContext>({
    route: vi.fn(async (_pattern, handler) => {
      httpHandler = handler
    }),
    routeWebSocket: vi.fn(async (_pattern, handler) => {
      wsHandler = handler
    }),
    request: {
      fetch: vi.fn(async (url: string) => {
        if (onFetch) return onFetch(url)
        throw new Error(`unexpected fetch ${url}`)
      }),
    },
  })
  return {
    context,
    dispatchHttp: async (route: Route) => {
      if (!httpHandler) throw new Error('route handler not registered')
      await httpHandler(route)
    },
    dispatchWs: async (ws: WebSocketRoute) => {
      if (!wsHandler) throw new Error('ws handler not registered')
      await wsHandler(ws)
    },
  }
}

function fakeApiResponse(status: number, headers: Readonly<Record<string, string>>) {
  const dispose = vi.fn(async () => undefined)
  return {
    response: fromPartial<APIResponse>({
      status: () => status,
      headers: () => ({ ...headers }),
      dispose,
    }),
    dispose,
  }
}

function fakeRoute(url: string, options: { readonly fetchResponse?: APIResponse } = {}) {
  const abort = vi.fn(async () => undefined)
  const cont = vi.fn(async () => undefined)
  const fulfill = vi.fn(async () => undefined)
  const fetch = vi.fn(async () => {
    if (!options.fetchResponse) throw new Error(`no fetch response for ${url}`)
    return options.fetchResponse
  })
  const route = fromPartial<Route>({
    request: () =>
      fromPartial<Request>({
        url: () => url,
        method: () => 'GET',
        headers: () => ({}),
        postDataBuffer: () => null,
      }),
    abort,
    continue: cont,
    fulfill,
    fetch,
  })
  return { route, abort, cont, fulfill, fetch }
}

describe('routeRequests redirect, WebSocket, and inline-scheme enforcement', () => {
  it.each(['http://127.0.0.1:8443/admin', 'https://127.0.0.1:8443/admin'])(
    'refuses a stubbed 302 redirect to local address %s',
    async (location) => {
      const { context, dispatchHttp } = fakeContext()
      const refusals = await routeRequests(
        context,
        {
          reachesLocalNetwork: async (url) => url.includes('127.0.0.1'),
          answerPublicRequest: () => ({ status: 302, headers: { location }, body: '' }),
        },
        SITE,
      )
      const { route, abort, fulfill } = fakeRoute('https://public.example.test/start')

      await dispatchHttp(route)

      expect(abort).toHaveBeenCalledWith('blockedbyclient')
      expect(fulfill).not.toHaveBeenCalled()
      expect(refusals).toContainEqual(
        expect.objectContaining({ kind: 'request-refused', url: location }),
      )
    },
  )

  it('refuses a 302 downgrade from https: to http: and follows a safe relative https: redirect when stubbed', async () => {
    const final = fakeApiResponse(200, { 'content-type': 'application/json' })
    const { context, dispatchHttp } = fakeContext(async () => final.response)
    const refusals = await routeRequests(
      context,
      {
        reachesLocalNetwork: async () => false,
        answerPublicRequest: () => null,
      },
      SITE,
    )

    const downgrade = fakeRoute('https://public.example.test/old', {
      fetchResponse: fakeApiResponse(302, { location: 'http://public.example.test/plain' })
        .response,
    })
    await dispatchHttp(downgrade.route)
    expect(downgrade.abort).toHaveBeenCalledWith('blockedbyclient')
    expect(refusals).toContainEqual(
      expect.objectContaining({
        kind: 'request-refused',
        url: 'http://public.example.test/plain',
      }),
    )

    const safe = fakeRoute('https://public.example.test/dir/start', {
      fetchResponse: fakeApiResponse(302, { location: '../next.json' }).response,
    })
    await dispatchHttp(safe.route)
    expect(safe.fulfill).toHaveBeenCalledWith({ response: final.response })
  })

  it('continues allowed real-network https: requests natively so the context proxy checks every hop', async () => {
    const { context, dispatchHttp } = fakeContext()
    await routeRequests(context, { reachesLocalNetwork: async () => false }, SITE)

    const { route, cont, abort, fetch } = fakeRoute('https://public.example.test/esm.mjs')
    await dispatchHttp(route)

    expect(cont).toHaveBeenCalledTimes(1)
    expect(abort).not.toHaveBeenCalled()
    expect(fetch).not.toHaveBeenCalled()
  })

  it('continues data: and blob: requests while aborting file: and ftp:', async () => {
    const { context, dispatchHttp } = fakeContext()
    await routeRequests(context, { reachesLocalNetwork: async () => false }, SITE)

    for (const allowed of ['data:image/svg+xml,<svg/>', 'blob:https://frame.test/abc']) {
      const { route, cont, abort } = fakeRoute(allowed)
      await dispatchHttp(route)
      expect(cont).toHaveBeenCalledTimes(1)
      expect(abort).not.toHaveBeenCalled()
    }

    for (const blocked of ['file:///etc/passwd', 'ftp://public.example.test/file']) {
      const { route, cont, abort } = fakeRoute(blocked)
      await dispatchHttp(route)
      expect(abort).toHaveBeenCalledWith('blockedbyclient')
      expect(cont).not.toHaveBeenCalled()
    }
  })

  it('refuses local and non-wss WebSockets and connects public wss WebSockets', async () => {
    const { context, dispatchWs } = fakeContext()
    const refusals = await routeRequests(
      context,
      { reachesLocalNetwork: async (url) => url.includes('127.0.0.1') },
      SITE,
    )

    const makeWs = (url: string) => {
      const close = vi.fn(async () => undefined)
      const connectToServer = vi.fn()
      return {
        ws: fromPartial<WebSocketRoute>({ url: () => url, close, connectToServer }),
        close,
        connectToServer,
      }
    }

    for (const blockedUrl of ['wss://127.0.0.1:8443/ws', 'ws://public.example.test/ws']) {
      const ws = makeWs(blockedUrl)
      await dispatchWs(ws.ws)
      expect(ws.close).toHaveBeenCalledTimes(1)
      expect(ws.connectToServer).not.toHaveBeenCalled()
    }

    const publicWs = makeWs('wss://public.example.test/ws')
    await dispatchWs(publicWs.ws)
    expect(publicWs.connectToServer).toHaveBeenCalledTimes(1)
    expect(publicWs.close).not.toHaveBeenCalled()

    expect(refusals.map((entry) => entry.url)).toEqual([
      'wss://127.0.0.1:8443/ws',
      'ws://public.example.test/ws',
    ])
  })
})

describe('watchRequests script and stylesheet load failures', () => {
  it('records 404, network, and client-blocked failures for scripts and stylesheets while skipping aborted/CSP ones', () => {
    const listeners = new Map<string, (arg: unknown) => void>()
    const page = fromPartial<Page>({
      on: vi.fn((event: string, listener: (arg: unknown) => void) => {
        listeners.set(event, listener)
        return page
      }),
    })
    const watch = watchRequests(page)

    const emitResponse = (resourceType: string, url: string, status: number) =>
      listeners.get('response')?.(
        fromPartial<Response>({
          status: () => status,
          url: () => url,
          request: () => fromPartial<Request>({ resourceType: () => resourceType }),
        }),
      )
    const emitFailed = (resourceType: string, url: string, errorText: string) =>
      listeners.get('requestfailed')?.(
        fromPartial<Request>({
          resourceType: () => resourceType,
          url: () => url,
          failure: () => ({ errorText }),
        }),
      )

    emitResponse('script', 'https://cdn.example.test/mod.js', 404)
    emitResponse('stylesheet', 'https://cdn.example.test/app.css', 500)
    emitFailed('script', 'https://cdn.example.test/down.js', 'net::ERR_CONNECTION_REFUSED')
    emitFailed('script', 'https://cdn.example.test/blocked.js', 'net::ERR_BLOCKED_BY_CLIENT')
    emitFailed('stylesheet', 'https://cdn.example.test/blocked.css', 'net::ERR_BLOCKED_BY_CLIENT')
    emitFailed('stylesheet', 'https://cdn.example.test/aborted.css', 'net::ERR_ABORTED')
    emitFailed('script', 'http://cdn.example.test/csp.js', 'net::ERR_BLOCKED_BY_CSP')

    expect(watch.errors.map((error) => error.message)).toEqual([
      'Failed to load script: https://cdn.example.test/mod.js',
      'Failed to load link: https://cdn.example.test/app.css',
      'Failed to load script: https://cdn.example.test/down.js',
      'Failed to load script: https://cdn.example.test/blocked.js',
      'Failed to load link: https://cdn.example.test/blocked.css',
    ])
  })
})
