/**
 * The renderer build's shape: no legacy editor assets, no deferred code-rendering asset in what
 * `index.html` loads at boot, exactly one syntax worker, focused editor and editor worker, a
 * chunk for every chat surface source, every Shiki grammar and theme built once, under
 * `assets/shiki/` (scripts/vite/shared-shiki-resources.ts), and no stylesheet with Tailwind's
 * `@property` fallback layer (scripts/vite/tailwind-property-fallback.ts). Its sizes (the entry, the initial graph, the chat surface,
 * the workers) are budgets in performance/perf-budgets.json, which the `perf-budgets` step checks
 * (scripts/perf-gate/build-metrics.ts); this prints them for reference and fails on none.
 */
import fs from 'node:fs/promises'
import path from 'node:path'
import { bundledLanguagesInfo, bundledThemesInfo } from 'shiki'
import {
  chatSurfaceSources,
  DEFERRED_RENDERER_ASSETS,
  deferredRendererAsset,
  initialRendererScripts,
  lazySurfaceChunkFiles,
  parseRendererManifest,
} from './renderer-chunk-graph'
import { hasPropertiesLayer } from './vite/tailwind-property-fallback'

const RENDERER_DIRECTORY = path.resolve('out/renderer')
const ASSETS_DIRECTORY = path.join(RENDERER_DIRECTORY, 'assets')
const RENDERER_MANIFEST = path.join(RENDERER_DIRECTORY, '.vite/manifest.json')
const SHARED_SHIKI_DIRECTORY = path.join(ASSETS_DIRECTORY, 'shiki')
/** A content-hashed chunk name: `typescript-j_1H8WHN.js` is `typescript`. */
const HASHED_CHUNK = /^(.+)-[\w-]{8}\.js$/u
const FORBIDDEN_INITIAL_ASSET_PATTERN =
  /(?:ChatDiffPane|DiffBlock|FocusedSourceEditor|pierre-syntax-runtime|syntax\.worker|worker-)/u

async function bytesOf(directory: string, files: readonly string[]) {
  const sizes = await Promise.all(
    files.map(async (file) => (await fs.stat(path.join(directory, file))).size),
  )
  return sizes.reduce((total, size) => total + size, 0)
}

/**
 * Each grammar and theme is one file under `assets/shiki/`, and at most one top-level chunk holds
 * what several of them share. A second `typescript-<hash>.js` means a worker bundled its own copy.
 */
async function assertSharedShikiResources(assets: readonly string[]) {
  const expected = [
    ...bundledLanguagesInfo.map((language) => `langs/${language.id}.js`),
    ...bundledThemesInfo.map((theme) => `themes/${theme.id}.js`),
    'engine/wasm-inlined.js',
  ]
  const present = await Promise.all(
    expected.map((file) =>
      fs.stat(path.join(SHARED_SHIKI_DIRECTORY, file)).then(
        () => true,
        () => false,
      ),
    ),
  )
  const missing = expected.filter((_, index) => !present[index])
  if (missing.length > 0) {
    throw new Error(`Shared Shiki files missing from assets/shiki/: ${missing.join(', ')}`)
  }
  const resourceIds = new Set([
    ...bundledLanguagesInfo.map((language) => language.id),
    ...bundledThemesInfo.map((theme) => theme.id),
  ])
  const copies = new Map<string, string[]>()
  for (const asset of [...assets].sort()) {
    const id = HASHED_CHUNK.exec(asset)?.[1]
    if (id === undefined || !resourceIds.has(id)) continue
    copies.set(id, [...(copies.get(id) ?? []), asset])
  }
  const duplicated = [...copies.values()].filter((files) => files.length > 1)
  if (duplicated.length > 0) {
    throw new Error(
      `Shiki grammars or themes are bundled more than once: ${duplicated.map((files) => files.join(' + ')).join(', ')}`,
    )
  }
}

/** No built stylesheet has a properties layer: Tailwind's output changed under the plugin. */
async function assertNoPropertyFallback(assets: readonly string[]) {
  const stylesheets = assets.filter((asset) => asset.endsWith('.css'))
  const sources = await Promise.all(
    stylesheets.map((asset) => fs.readFile(path.join(ASSETS_DIRECTORY, asset), 'utf8')),
  )
  const kept = stylesheets.filter((_, index) => hasPropertiesLayer(sources[index] ?? ''))
  if (kept.length > 0) {
    throw new Error(
      `A properties layer, Tailwind's @property fallback, is still in ${kept.join(', ')}: scripts/vite/tailwind-property-fallback.ts no longer drops it.`,
    )
  }
}

async function main() {
  const assets = await fs.readdir(ASSETS_DIRECTORY)
  const legacyAssets = assets.filter((asset) => /monaco|ts\.worker/iu.test(asset))
  if (legacyAssets.length > 0) {
    throw new Error(`Legacy editor assets found: ${legacyAssets.join(', ')}`)
  }
  await assertSharedShikiResources(assets)
  await assertNoPropertyFallback(assets)
  const initial = initialRendererScripts(
    await fs.readFile(path.join(RENDERER_DIRECTORY, 'index.html'), 'utf8'),
  )
  const forbidden = initial.assets.filter((asset) => FORBIDDEN_INITIAL_ASSET_PATTERN.test(asset))
  if (forbidden.length > 0) {
    throw new Error(
      `Deferred code-rendering assets entered the initial graph: ${forbidden.join(', ')}`,
    )
  }
  const manifest = parseRendererManifest(JSON.parse(await fs.readFile(RENDERER_MANIFEST, 'utf8')))
  const chatSurface = lazySurfaceChunkFiles(
    manifest,
    chatSurfaceSources(manifest),
    new Set(initial.assets.map((asset) => `assets/${asset}`)),
  )
  const lines = [
    `renderer.initial.entry.bytes: ${String(await bytesOf(ASSETS_DIRECTORY, [initial.entry]))} (${initial.entry})`,
    `renderer.initial.bytes: ${String(await bytesOf(ASSETS_DIRECTORY, initial.assets))} in ${String(initial.assets.length)} scripts`,
    `renderer.chat-surface.bytes: ${String(await bytesOf(RENDERER_DIRECTORY, chatSurface))} in ${String(chatSurface.length)} chunks`,
  ]
  for (const deferred of DEFERRED_RENDERER_ASSETS) {
    const asset = deferredRendererAsset(assets, deferred)
    lines.push(`${deferred.metric}: ${String(await bytesOf(ASSETS_DIRECTORY, [asset]))} (${asset})`)
  }
  process.stdout.write(`${lines.join('\n')}\n`)
}

void main().catch((error: unknown) => {
  console.error(error)
  process.exitCode = 1
})
