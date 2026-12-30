/**
 * Explicit standalone export for opening an inline visualization in the system's default web
 * browser (ADR 0111). Loaded lazily on click from `inline-visualization-frame-handler.ts` so the
 * standalone kit stays out of the main startup bundle.
 *
 * Serves the sandboxed standalone HTML over an ephemeral `127.0.0.1` loopback HTTP URL opened via
 * `openExternal` (rather than `openPath` on a `.html` file) so it always launches the default web
 * browser even when a developer bound `.html` files to a code editor, and writes zero files to disk.
 */
import { SessionId } from '@shared/types/brand'
import type {
  InlineVisualizationOpenInBrowserInput,
  InlineVisualizationReadResult,
} from '@shared/types/inline-visualization'
import { loadHttpServer } from './adapters/http-server/http-server'
import visualizeKitRuntime from './adapters/pi/visualize-skill/kit/visualize-kit-entry?frame-runtime'
import { readInlineVisualizationSource } from './application/inline-visualization-source-service'
import { openExternal } from './desktop-ui'
import {
  baseStyleAsset,
  escapeHtmlAttribute,
  lucideRuntimeScriptAsset,
  TEXT_HTML_CONTENT_TYPE,
} from './inline-visualization-frame-document'

const LOOPBACK_HOST = '127.0.0.1'
const HTTP_OK = 200
const HTTP_NOT_FOUND = 404
const MAX_STORED_PAGES = 20

// Keep aligned with render.py.raw and VISUALIZATION_CONTENT_SECURITY_POLICY (ADR 0111).
export const STANDALONE_FRAME_CSP = [
  "default-src 'none'",
  "script-src 'unsafe-inline' 'unsafe-eval' 'wasm-unsafe-eval' blob: data: https:",
  "style-src 'unsafe-inline' blob: data: https:",
  'img-src data: blob: https:',
  'font-src blob: data: https:',
  'media-src blob: data: https:',
  'connect-src https: wss: blob: data:',
  'worker-src https: blob:',
  'frame-src https:',
  "object-src 'none'",
  "base-uri 'none'",
  "form-action 'none'",
].join('; ')

// A srcdoc iframe inherits the outer page's CSP, so the outer shell allows the same sources plus `'self'`.
const STANDALONE_SHELL_CSP = STANDALONE_FRAME_CSP.replace(
  'frame-src https:',
  "frame-src 'self' https:",
)

function scriptSafeSource(runtime: string) {
  return runtime.replace(/<\/script/giu, '<\\/script')
}

/**
 * Wraps an HTML fragment in a sandboxed standalone document (`sandbox="allow-scripts"`, no
 * `allow-same-origin` so the browser keeps it in an opaque origin that cannot reach loopback
 * services or local files).
 */
export function renderStandaloneInlineVisualizationHtml(input: {
  readonly contents: string
  readonly title: string
  readonly theme: 'light' | 'dark'
  readonly stylesheet: string
  readonly lucideRuntime: string
  readonly kitRuntime: string
}) {
  const documentTitle = escapeHtmlAttribute(input.title.trim() || 'Visualization')
  const themeBackground = input.theme === 'dark' ? 'rgb(24 24 24)' : 'rgb(255 255 255)'
  const innerHtml = [
    '<!doctype html>',
    `<html lang="en" data-theme="${input.theme}" data-visualize-standalone>`,
    '<head>',
    '<meta charset="utf-8">',
    '<meta name="viewport" content="width=device-width, initial-scale=1">',
    '<meta name="referrer" content="no-referrer">',
    `<meta http-equiv="Content-Security-Policy" content="${STANDALONE_FRAME_CSP}">`,
    `<title>${documentTitle}</title>`,
    `<style>${input.stylesheet}\nhtml>body{padding:0}</style>`,
    '</head>',
    '<body>',
    input.contents,
    `<script id="codex-visualization-lucide">\n${scriptSafeSource(input.lucideRuntime)}\n</script>`,
    `<script id="codex-visualization-kit">\n${scriptSafeSource(input.kitRuntime)}\n</script>`,
    '</body>',
    '</html>',
  ].join('\n')

  return [
    '<!doctype html>',
    `<html lang="en" data-theme="${input.theme}" data-visualize-standalone>`,
    '<head>',
    '<meta charset="utf-8">',
    '<meta name="viewport" content="width=device-width, initial-scale=1">',
    '<meta name="referrer" content="no-referrer">',
    `<meta http-equiv="Content-Security-Policy" content="${STANDALONE_SHELL_CSP}">`,
    `<title>${documentTitle}</title>`,
    `<style>:root{color-scheme:${input.theme};background:${themeBackground}}html,body{margin:0}body{box-sizing:border-box;padding:1rem;background:inherit}iframe{display:block;width:100%;height:calc(100vh - 2rem);margin:0 auto;border:0}</style>`,
    '</head>',
    '<body>',
    `<iframe sandbox="allow-scripts" referrerpolicy="no-referrer" title="${documentTitle}" srcdoc="${escapeHtmlAttribute(innerHtml)}"></iframe>`,
    '</body>',
    '</html>',
  ].join('\n')
}

interface StandaloneBrowserServer {
  readonly port: number
  readonly close: () => Promise<void>
}

const storedPages = new Map<string, string>()
let activeServerPromise: Promise<StandaloneBrowserServer> | null = null

function storeStandalonePage(html: string) {
  const token = globalThis.crypto.randomUUID()
  const route = `/${token}.html`
  storedPages.set(route, html)
  while (storedPages.size > MAX_STORED_PAGES) {
    const oldest = storedPages.keys().next().value
    if (oldest === undefined) break
    storedPages.delete(oldest)
  }
  return route
}

async function startStandaloneBrowserServer() {
  const { serveNodeHttpListener } = await loadHttpServer()
  return serveNodeHttpListener({ host: LOOPBACK_HOST, port: 0 }, (request, response) => {
    const pathOnly = (request.url ?? '').split('?')[0] ?? ''
    const html = request.method === 'GET' ? storedPages.get(pathOnly) : undefined
    if (html === undefined) {
      response.writeHead(HTTP_NOT_FOUND, {
        'content-type': 'text/plain; charset=utf-8',
        connection: 'close',
      })
      response.end('Not found')
      return
    }
    response.writeHead(HTTP_OK, {
      'content-type': TEXT_HTML_CONTENT_TYPE,
      'content-security-policy': STANDALONE_SHELL_CSP,
      'referrer-policy': 'no-referrer',
      'x-content-type-options': 'nosniff',
      'cache-control': 'no-store',
      connection: 'close',
    })
    response.end(html)
  })
}

async function ensureStandaloneBrowserServer() {
  if (activeServerPromise === null) {
    activeServerPromise = startStandaloneBrowserServer().catch((error: unknown) => {
      activeServerPromise = null
      throw error
    })
  }
  return activeServerPromise
}

/** Closes the loopback preview server and clears stored pages. */
export async function closeStandaloneVisualizationBrowserServer() {
  storedPages.clear()
  const current = activeServerPromise
  activeServerPromise = null
  if (current !== null) {
    const server = await current.catch(() => null)
    await server?.close()
  }
}

export interface OpenInlineVisualizationInBrowserDependencies {
  readonly readSource?: (input: {
    readonly sessionId: SessionId
    readonly sourcePath: string
  }) => Promise<InlineVisualizationReadResult>
  readonly loadLucide?: () => Promise<{ readonly body: string }>
  readonly openUrl?: (url: string) => Promise<void>
}

async function defaultReadSource(input: {
  readonly sessionId: SessionId
  readonly sourcePath: string
}) {
  const { runGuiEffect } = await import('./gui-runtime')
  return runGuiEffect(readInlineVisualizationSource(input))
}

/**
 * Authorizes and reads the live visualization source, registers a sandboxed standalone HTML page
 * on the loopback HTTP server, and opens its URL in the system's default web browser.
 */
export async function openInlineVisualizationInBrowser(
  input: InlineVisualizationOpenInBrowserInput['openInBrowser'],
  dependencies: OpenInlineVisualizationInBrowserDependencies = {},
) {
  const readSource = dependencies.readSource ?? defaultReadSource
  const source = await readSource({
    sessionId: SessionId(input.sessionId),
    sourcePath: input.sourcePath,
  })
  if (source.status !== 'loaded') {
    throw new Error(`Could not open visualization (${source.reason}).`)
  }
  const lucide = await (dependencies.loadLucide ?? lucideRuntimeScriptAsset)()
  const html = renderStandaloneInlineVisualizationHtml({
    contents: source.contents,
    title: input.title,
    theme: input.theme,
    stylesheet: baseStyleAsset().body,
    lucideRuntime: lucide.body,
    kitRuntime: visualizeKitRuntime,
  })
  const server = await ensureStandaloneBrowserServer()
  const route = storeStandalonePage(html)
  const url = `http://${LOOPBACK_HOST}:${String(server.port)}${route}`
  try {
    await (dependencies.openUrl ?? openExternal)(url)
  } catch (error) {
    storedPages.delete(route)
    throw error
  }
  return true
}
