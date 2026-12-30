/**
 * Explicit standalone export for opening an inline visualization in the system browser (ADR 0111).
 * Loaded lazily on click from `inline-visualization-frame-handler.ts` so the standalone kit stays
 * out of the main startup bundle.
 */
import { SessionId } from '@shared/types/brand'
import type {
  InlineVisualizationOpenInBrowserInput,
  InlineVisualizationReadResult,
} from '@shared/types/inline-visualization'
import * as Effect from 'effect/Effect'
import * as Option from 'effect/Option'
import visualizeKitRuntime from './adapters/pi/visualize-skill/kit/visualize-kit-entry?frame-runtime'
import { readInlineVisualizationSource } from './application/inline-visualization-source-service'
import { appPaths } from './desktop-shell/app-paths'
import { openPath } from './desktop-ui'
import {
  baseStyleAsset,
  escapeHtmlAttribute,
  lucideRuntimeScriptAsset,
} from './inline-visualization-frame-document'
import { withFileSystem } from './platform/platform-file-errors'
import { platformPath } from './platform/platform-services'

const STANDALONE_SUBDIRECTORY = ['tmp', 'visualizations'] as const
const STANDALONE_DIR_MODE = 0o700
const STANDALONE_FILE_MODE = 0o600
const STANDALONE_MAX_AGE_MS = 24 * 60 * 60 * 1000
const MAX_SLUG_LENGTH = 48
const SHORT_ID_LENGTH = 8

// Keep aligned with render.py.raw and VISUALIZATION_CONTENT_SECURITY_POLICY (ADR 0111).
const STANDALONE_FRAME_CSP = [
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

function safeFileSlug(title: string, sourcePath: string) {
  const path = platformPath()
  const base = title.trim() || path.basename(sourcePath, path.extname(sourcePath))
  const slug = base
    .toLowerCase()
    .replace(/[^a-z0-9]+/gu, '-')
    .replace(/^-+|-+$/gu, '')
    .slice(0, MAX_SLUG_LENGTH)
  return slug || 'visualization'
}

/**
 * Wraps an HTML fragment in a sandboxed standalone document (`sandbox="allow-scripts"`, no
 * `allow-same-origin` so the browser keeps it in an opaque origin that cannot read local files).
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

export interface OpenInlineVisualizationInBrowserDependencies {
  readonly readSource?: (input: {
    readonly sessionId: SessionId
    readonly sourcePath: string
  }) => Promise<InlineVisualizationReadResult>
  readonly loadLucide?: () => Promise<{ readonly body: string }>
  readonly openFile?: (targetPath: string) => Promise<string>
  readonly tempRoot?: string
}

async function defaultReadSource(input: {
  readonly sessionId: SessionId
  readonly sourcePath: string
}) {
  const { runGuiEffect } = await import('./gui-runtime')
  return runGuiEffect(readInlineVisualizationSource(input))
}

async function pruneStaleStandaloneFiles(dir: string, nowMs: number) {
  const path = platformPath()
  await withFileSystem((fs) =>
    Effect.gen(function* () {
      const entries = yield* fs.readDirectory(dir)
      for (const entry of entries) {
        if (!entry.endsWith('.html')) continue
        const target = path.join(dir, entry)
        const info = yield* fs.stat(target)
        const mtimeMs = Option.isSome(info.mtime) ? info.mtime.value.getTime() : nowMs
        if (nowMs - mtimeMs > STANDALONE_MAX_AGE_MS) {
          yield* fs.remove(target)
        }
      }
    }),
  ).catch(() => undefined)
}

/**
 * Authorizes and reads the live visualization source, wraps it as a sandboxed standalone HTML
 * file in an app-private userData temp folder, and hands it to the system default browser via
 * `openPath`.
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
  const path = platformPath()
  const dir = path.join(dependencies.tempRoot ?? appPaths.userData(), ...STANDALONE_SUBDIRECTORY)
  const slug = safeFileSlug(input.title, input.sourcePath)
  const filePath = path.join(
    dir,
    `${slug}-${globalThis.crypto.randomUUID().slice(0, SHORT_ID_LENGTH)}.html`,
  )
  await withFileSystem((fs) =>
    fs.makeDirectory(dir, { recursive: true, mode: STANDALONE_DIR_MODE }),
  )
  await pruneStaleStandaloneFiles(dir, Date.now())
  await withFileSystem((fs) => fs.writeFileString(filePath, html, { mode: STANDALONE_FILE_MODE }))
  const openError = await (dependencies.openFile ?? openPath)(filePath)
  if (openError.length > 0) {
    throw new Error(openError)
  }
  return true
}
