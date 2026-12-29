import http from 'node:http'
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { SessionId } from '@shared/types/brand'
import type { InlineVisualizationReadResult } from '@shared/types/inline-visualization'
import { createLocalNetworkRequestCheck } from '../../../platform/local-network-request-check'
import { makeVisualizationCheckEngine } from '../visualization-check-engine'
import type { VisualizationCheckTiming } from '../visualization-check-render'
import { answerFixturePublicRequest } from './visualization-check-public-web'
import { startRealHostBrowser } from './visualization-check-real-browser'

/**
 * The Visualization check on the Host's real headless browser (ADR 0111): fragments of the kinds
 * models write, rendered in the transcript frame's document, content policy and frame rules. The
 * public web is answered locally (visualization-check-public-web.ts), so the test needs the browser
 * download once and no network after it. The browser is obtained as the Host obtains it
 * (visualization-check-real-browser.ts); a machine that cannot run it fails the test, as it should.
 */

const FIXTURES = path.join(__dirname, 'fixtures', 'visualizations')
const SESSION = SessionId('visualization-check-session')
const WORKDIR = '/work'
export const TEST_TIMEOUT_MS = 90_000

export const FAST_TIMING = {
  readyGraceMs: 2_000,
  quietMs: 150,
  quietMaxMs: 2_000,
  settleMs: 250,
  callMs: 8_000,
  unresponsiveMs: 10_000,
  heartbeatMs: 5_000,
} as const satisfies VisualizationCheckTiming

/** A hung page is ended after a short wait here, as the host would after ten seconds. */
export const HANG_TIMING = { ...FAST_TIMING, unresponsiveMs: 1_500, callMs: 6_000 } as const

/** Public hosts the fixtures use resolve to public addresses; `internal.example.test` rebinds to a private one. */
const NAMES: Record<string, readonly string[]> = {
  'cdn.jsdelivr.net': ['104.16.85.20'],
  'cdn.plot.ly': ['104.16.1.1'],
  'cdn.tailwindcss.com': ['104.16.2.2'],
  'cdn.example.test': ['198.51.100.7'],
  'elsewhere.example.test': ['198.51.100.8'],
  'avatars.githubusercontent.com': ['185.199.108.133'],
  'internal.example.test': ['10.0.0.5'],
}

export const lookups: string[] = []
async function resolveHost(hostname: string) {
  lookups.push(hostname)
  const addresses = NAMES[hostname]
  if (addresses === undefined) throw new Error(`no such host ${hostname}`)
  return addresses.map((address) => ({ address, family: 4 }))
}
const reachesLocalNetwork = createLocalNetworkRequestCheck(resolveHost)

const sources = new Map<string, string>()
export function fixture(name: string) {
  return readFileSync(path.join(FIXTURES, `${name}.html.raw`), 'utf8')
}
function addSource(name: string, contents: string) {
  const sourcePath = `${WORKDIR}/${name}.html`
  sources.set(sourcePath, contents)
  return sourcePath
}

function readSource(request: { readonly sourcePath: string }) {
  const contents = sources.get(request.sourcePath)
  const result: InlineVisualizationReadResult =
    contents === undefined
      ? { status: 'unavailable', reason: 'missing' }
      : { status: 'loaded', contents, sizeBytes: Buffer.byteLength(contents) }
  return Promise.resolve(result)
}

export const publicRequests: string[] = []
function answerPublicRequest(url: string) {
  publicRequests.push(url)
  return answerFixturePublicRequest(url)
}

let browser: Awaited<ReturnType<typeof startRealHostBrowser>> | null = null

function engine(timing: VisualizationCheckTiming = FAST_TIMING) {
  if (browser === null) throw new Error('the browser did not start')
  return makeVisualizationCheckEngine({
    acquireBrowser: browser.acquireBrowser,
    readSource,
    reachesLocalNetwork,
    resolveHost,
    answerPublicRequest,
    timing,
  })
}

export async function check(
  name: string,
  contents: string,
  options: { readonly timing?: VisualizationCheckTiming; readonly all?: boolean } = {},
) {
  const sourcePath = addSource(name, contents)
  return engine(options.timing).check({
    sessionId: SESSION,
    sourcePath,
    ...(options.all === true ? {} : { widths: [360], appearances: ['light'] as const }),
  })
}

export function codes(result: { readonly findings: readonly { readonly code: string }[] }) {
  return result.findings.map((finding) => finding.code)
}

/** Starts the Host's real headless browser, waiting through its first download. */
export async function startCheckBrowser() {
  browser = await startRealHostBrowser()
  return browser.readyLease()
}

export async function stopCheckBrowser() {
  await browser?.close()
  browser = null
}

/** A real loopback HTTP/WS server that counts every TCP connection, request, and upgrade. */
export async function startLoopbackProbeServer() {
  const counts = { connections: 0, requests: 0, upgrades: 0 }
  const server = http.createServer((_req, res) => {
    counts.requests += 1
    res.writeHead(200, { 'content-type': 'text/plain' })
    res.end('leaked')
  })
  server.on('connection', () => {
    counts.connections += 1
  })
  server.on('upgrade', (_req, socket) => {
    counts.upgrades += 1
    socket.destroy()
  })
  const port = await new Promise<number>((resolve, reject) => {
    server.once('error', reject)
    server.listen(0, '127.0.0.1', () => {
      const address = server.address()
      if (address === null || typeof address === 'string') {
        reject(new Error('loopback server did not bind'))
        return
      }
      resolve(address.port)
    })
  })
  const close = async () => {
    server.closeAllConnections?.()
    await new Promise<void>((resolve) => {
      server.close(() => resolve())
    })
  }
  return { port, counts, close }
}

/** Fragment attempting SharedWorker, Dedicated Worker WS, and synchronous about:blank iframe WS to loopback. */
export function loopbackBypassProbeHtml(port: number) {
  const p = String(port)
  return `<div id="p" style="display:none"></div><script>
const done = new Set();
const expected = typeof SharedWorker === 'function' ? ['shared', 'worker', 'iframe'] : ['worker', 'iframe'];
function mark(name, ok) {
  if (!ok) throw new Error(name + ' unexpectedly connected');
  done.add(name);
  if (expected.every((k) => done.has(k))) {
    const el = document.getElementById('p');
    el.style.display = 'block';
    el.textContent = [...done].sort().join(',');
  }
}
const sharedCode = [
  'onconnect = (event) => {',
  '  const portObj = event.ports[0];',
  '  Promise.all([',
  '    fetch("http://127.0.0.1:${p}/shared-http").then(() => false, () => true),',
  '    fetch("https://127.0.0.1:${p}/shared-https").then(() => false, () => true),',
  '    new Promise((resolve) => {',
  '      try {',
  '        const ws = new WebSocket("wss://127.0.0.1:${p}/shared-ws");',
  '        ws.onopen = () => resolve(false);',
  '        ws.onerror = () => resolve(true);',
  '        ws.onclose = () => resolve(true);',
  '      } catch { resolve(true); }',
  '    })',
  '  ]).then((results) => portObj.postMessage(results.every(Boolean)));',
  '};',
].join('\\n');
if (typeof SharedWorker === 'function') {
  const sw = new SharedWorker(URL.createObjectURL(new Blob([sharedCode], { type: 'text/javascript' })));
  sw.port.onmessage = (e) => mark('shared', e.data === true);
  sw.port.start();
}
const workerCode = [
  'try {',
  '  const ws = new WebSocket("wss://127.0.0.1:${p}/worker-ws");',
  '  ws.onopen = () => postMessage(false);',
  '  ws.onerror = () => postMessage(true);',
  '  ws.onclose = () => postMessage(true);',
  '} catch { postMessage(true); }',
].join('\\n');
const w = new Worker(URL.createObjectURL(new Blob([workerCode], { type: 'text/javascript' })));
w.onmessage = (e) => mark('worker', e.data === true);

const frame = document.createElement('iframe');
document.body.appendChild(frame);
try {
  const ws = new frame.contentWindow.WebSocket('wss://127.0.0.1:${p}/iframe-ws');
  ws.onopen = () => mark('iframe', false);
  ws.onerror = () => mark('iframe', true);
  ws.onclose = () => mark('iframe', true);
} catch {
  mark('iframe', true);
}
</script>`
}
