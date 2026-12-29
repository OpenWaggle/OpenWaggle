import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import {
  check,
  codes,
  HANG_TIMING,
  lookups,
  loopbackBypassProbeHtml,
  publicRequests,
  startCheckBrowser,
  startLoopbackProbeServer,
  stopCheckBrowser,
  TEST_TIMEOUT_MS,
} from './visualization-check-integration-support'
import { REAL_BROWSER_DOWNLOAD_TIMEOUT_MS } from './visualization-check-real-browser'

/** The frame rules and network rules of the Visualization check on the Host's real headless browser (ADR 0111): refused local requests, a frame that navigates or hangs, a blank page, and each frame's own origin. */

describe('the frame and network rules of the Visualization check, on the Host headless browser', () => {
  beforeAll(async () => {
    const lease = await startCheckBrowser()
    expect(lease.state).toBe('ready')
  }, REAL_BROWSER_DOWNLOAD_TIMEOUT_MS)

  afterAll(async () => {
    await stopCheckBrowser()
  })

  it(
    'fails a script that did not load and a script the policy refused',
    async () => {
      const result = await check(
        'missing-scripts',
        '<div id="m">hello</div><script src="https://cdn.example.test/missing.js"></script><script src="http://cdn.example.test/plain.js"></script>',
      )

      expect(result.status).toBe('failed')
      expect(codes(result)).toEqual(
        expect.arrayContaining(['script-load-failed', 'resource-refused', 'insecure-resource-url']),
      )
      expect(result.wouldEnd).toBeUndefined()
    },
    TEST_TIMEOUT_MS,
  )

  it(
    'refuses requests to local addresses, also when a public-looking name resolves to one',
    async () => {
      publicRequests.length = 0
      const result = await check(
        'local-requests',
        `<div id="l">local</div><script>
fetch('https://internal.example.test/secret.json').catch(() => {});
fetch('https://127.0.0.1:8443/admin').catch(() => {});
fetch('https://localhost:8443/').catch(() => {});
</script>`,
      )

      const refused = result.errors.filter((error) => error.kind === 'request-refused')
      expect(refused.map((error) => error.url)).toEqual(
        expect.arrayContaining([
          'https://internal.example.test/secret.json',
          'https://127.0.0.1:8443/admin',
          'https://localhost:8443/',
        ]),
      )
      expect(refused.every((error) => error.message.includes('local network'))).toBe(true)
      // None of them reached the network or the test's public web.
      expect(publicRequests.filter((url) => /internal|127\.0|localhost/.test(url))).toEqual([])
      expect(lookups).toContain('internal.example.test')
      expect(result.findings).toContainEqual(
        expect.objectContaining({ severity: 'warning', code: 'request-refused' }),
      )
      // The literal local addresses are also a static failure, with a fix.
      expect(codes(result)).toContain('local-address-url')
      expect(result.status).toBe('failed')
    },
    TEST_TIMEOUT_MS,
  )

  it(
    'ends a frame that navigates away',
    async () => {
      const result = await check(
        'navigates-away',
        `<div id="n">leaving</div><script>setTimeout(() => { location.href = 'https://elsewhere.example.test/' }, 400)</script>`,
      )

      expect(result.wouldEnd).toBe('navigated')
      expect(result.status).toBe('failed')
      expect(codes(result)).toContain('frame-ended-navigated')
    },
    TEST_TIMEOUT_MS,
  )

  it(
    'ends a frame that stops answering the host, without hanging the check',
    async () => {
      const result = await check(
        'hangs',
        `<div id="h">busy</div><script>setTimeout(() => { for (;;) {} }, 300)</script>`,
        { timing: HANG_TIMING },
      )

      expect(result.wouldEnd).toBe('unresponsive')
      expect(codes(result)).toContain('frame-ended-unresponsive')
      expect(result.status).toBe('failed')
    },
    TEST_TIMEOUT_MS,
  )

  it(
    'ends a frame whose page never finishes parsing',
    async () => {
      const result = await check('never-ready', `<div id="r">x</div><script>for (;;) {}</script>`, {
        timing: HANG_TIMING,
      })

      expect(result.wouldEnd).toBe('unresponsive')
      expect(result.status).toBe('failed')
    },
    TEST_TIMEOUT_MS,
  )

  it(
    'fails a blank result and a zero-height page',
    async () => {
      const empty = await check('blank-page', '<div id="b"></div>')
      const hidden = await check(
        'hidden-page',
        '<div id="h" style="height:0;overflow:hidden">hidden</div>',
      )

      expect(codes(empty)).toContain('blank-render')
      expect(empty.status).toBe('failed')
      expect(codes(hidden)).toContain('blank-render')
    },
    TEST_TIMEOUT_MS,
  )

  it(
    'keeps each frame in an origin of its own',
    async () => {
      const first = await check(
        'storage-one',
        '<div id="s">one</div><script>localStorage.setItem("k","v")</script>',
      )
      const second = await check(
        'storage-two',
        '<div id="s"></div><script>document.getElementById("s").textContent = localStorage.getItem("k") === null ? "empty" : "shared"</script>',
      )

      expect(first.status).toBe('clean')
      expect(second.status).toBe('clean')
    },
    TEST_TIMEOUT_MS,
  )

  it(
    'refuses 302 redirects to local addresses or http downgrades, while allowing safe https redirects',
    async () => {
      publicRequests.length = 0
      const result = await check(
        'redirect-ssrf',
        `<div id="r">pending</div><script>
fetch('https://cdn.example.test/redirect-http-local').catch(() => {});
fetch('https://cdn.example.test/redirect-https-local').catch(() => {});
fetch('https://cdn.example.test/redirect-http-downgrade').catch(() => {});
fetch('https://cdn.example.test/redirect-relative')
  .then((response) => response.json())
  .then((data) => { document.getElementById('r').textContent = data.ok ? 'followed' : 'bad' })
  .catch(() => {});
</script>`,
      )

      const refused = result.errors.filter((error) => error.kind === 'request-refused')
      expect(refused.map((error) => error.url)).toEqual(
        expect.arrayContaining([
          'http://127.0.0.1:8443/admin',
          'https://127.0.0.1:8443/admin',
          'http://cdn.example.test/plain.js',
        ]),
      )
      expect(publicRequests).toContain('https://cdn.example.test/redirect-target.json')
      expect(publicRequests.filter((url) => url.includes('127.0.0.1'))).toEqual([])
    },
    TEST_TIMEOUT_MS,
  )

  it(
    'refuses local WebSocket connections (wss://127.0.0.1)',
    async () => {
      const result = await check(
        'local-websocket',
        `<div id="w">ws</div><script>
const ws = new WebSocket('wss://127.0.0.1:8443/ws');
ws.onerror = () => {};
</script>`,
      )

      const refused = result.errors.filter((error) => error.kind === 'request-refused')
      expect(refused).toContainEqual(
        expect.objectContaining({
          kind: 'request-refused',
          url: 'wss://127.0.0.1:8443/ws',
        }),
      )
      expect(refused.some((error) => error.message.includes('local network'))).toBe(true)
    },
    TEST_TIMEOUT_MS,
  )

  it(
    'fails when an inline module script imports a 404 URL',
    async () => {
      const result = await check(
        'esm-missing-import',
        `<div id="e">esm</div><script type="module">import 'https://cdn.example.test/missing-module.js'</script>`,
      )

      expect(result.status).toBe('failed')
      expect(codes(result)).toContain('script-load-failed')
      expect(result.errors).toContainEqual(
        expect.objectContaining({
          kind: 'load-failed',
          url: 'https://cdn.example.test/missing-module.js',
          message: 'Failed to load script: https://cdn.example.test/missing-module.js',
        }),
      )
    },
    TEST_TIMEOUT_MS,
  )

  it(
    'allows data: and blob: resources without refusing them',
    async () => {
      const svgData =
        'data:image/svg+xml,' +
        encodeURIComponent(
          '<svg xmlns="http://www.w3.org/2000/svg" width="40" height="40"><rect width="40" height="40" fill="#3b82f6"/></svg>',
        )
      const result = await check(
        'data-and-blob',
        `<div id="d"><img id="i" src="${svgData}" width="40" height="40"><span id="b"></span></div><script>
const blobUrl = URL.createObjectURL(new Blob(['blob-ok'], { type: 'text/plain' }));
fetch(blobUrl).then((r) => r.text()).then((t) => { document.getElementById('b').textContent = t; });
</script>`,
      )

      expect(result.status).toBe('clean')
      expect(result.errors).toEqual([])
    },
    TEST_TIMEOUT_MS,
  )

  it(
    'blocks SharedWorker, Dedicated Worker WebSocket, and synchronous about:blank iframe WebSocket from hitting loopback',
    async () => {
      const probe = await startLoopbackProbeServer()
      try {
        const result = await check(
          'proxy-blocks-workers-and-iframe-ws',
          loopbackBypassProbeHtml(probe.port),
        )

        expect(probe.counts).toEqual({ connections: 0, requests: 0, upgrades: 0 })
        expect(result.browser.state).toBe('ready')
        // The page only un-hides #p once all three probes ran and failed to connect.
        expect(codes(result)).not.toContain('blank-render')
        expect(codes(result)).not.toContain('uncaught-error')
      } finally {
        await probe.close()
      }
    },
    TEST_TIMEOUT_MS,
  )

  it(
    'fails (not warns) when an inline ESM import or CSS @import is refused for a local target or local redirect',
    async () => {
      const cases = [
        [
          'esm-refused-local',
          `<div id="e1">esm</div><script type="module">import 'https://internal.example.test/mod.js'</script>`,
          'script-load-failed',
        ],
        [
          'esm-refused-redirect',
          `<div id="e2">esm</div><script type="module">import 'https://cdn.example.test/redirect-https-local'</script>`,
          'script-load-failed',
        ],
        [
          'css-refused-local',
          `<style>@import url('https://internal.example.test/style.css');</style><div id="c1">css</div>`,
          'stylesheet-load-failed',
        ],
        [
          'css-refused-redirect',
          `<style>@import url('https://cdn.example.test/redirect-https-local');</style><div id="c2">css</div>`,
          'stylesheet-load-failed',
        ],
      ] as const
      for (const [name, html, expectedCode] of cases) {
        const result = await check(name, html)
        expect(result.status).toBe('failed')
        expect(codes(result)).toContain(expectedCode)
      }
    },
    TEST_TIMEOUT_MS,
  )
})
