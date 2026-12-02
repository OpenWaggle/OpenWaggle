import { describe, expect, it } from 'vitest'
import { BROWSER_PREVIEW_PAGE_PRELOAD_FILE_NAME } from '../../src/main/adapters/electron/browser-preview/browser-preview-page-channel'
import { BROWSER_PREVIEW_PICTURE_IN_PICTURE_PRELOAD_FILE_NAME } from '../../src/main/adapters/electron/browser-preview/browser-preview-picture-in-picture-channel'
import {
  PRELOAD_ALLOWED_REQUIRES,
  preloadBundleFailures,
  preloadBundleModules,
} from '../preload-bundle-requires'

/** A preload as Rolldown writes it: CommonJS, `electron` required at the top. */
const SELF_CONTAINED =
  'let e=require(`electron`);e.contextBridge.exposeInMainWorld(`api`,{ping:()=>e.ipcRenderer.send(`ping`)});'

function build(sources: Record<string, string>) {
  return {
    files: Object.keys(sources),
    read: (file: string) => sources[file] ?? '',
  }
}

function failuresOf(sources: Record<string, string>) {
  const { files, read } = build(sources)
  return preloadBundleFailures(files, read)
}

const ALL_ENTRIES = Object.fromEntries(
  Object.keys(PRELOAD_ALLOWED_REQUIRES).map((file) => [file, SELF_CONTAINED]),
)

describe('preload bundle requires', () => {
  it('names every preload build entry the app loads by file name', () => {
    expect(Object.keys(PRELOAD_ALLOWED_REQUIRES)).toEqual(
      expect.arrayContaining([
        'index.js',
        BROWSER_PREVIEW_PAGE_PRELOAD_FILE_NAME,
        BROWSER_PREVIEW_PICTURE_IN_PICTURE_PRELOAD_FILE_NAME,
      ]),
    )
  })

  it('lists every module a bundle loads, inside functions too', () => {
    expect(
      preloadBundleModules(
        'const e=require("electron");function later(){return require(`./chunk-a1.js`)}' +
          'async function lazy(name){await import("./lazy.js");require(name)}',
      ),
    ).toEqual(['./chunk-a1.js', 'electron', 'import(./lazy.js)', 'require(<expression>)'])
  })

  it('accepts self-contained preloads and their source maps', () => {
    expect(failuresOf({ ...ALL_ENTRIES, 'index.js.map': '{}' })).toEqual([])
  })

  it('refuses Sentry in every preload: the build bundles it', () => {
    const sentry = `${SELF_CONTAINED}require("@sentry/electron/preload-namespaced");`
    expect(failuresOf({ ...ALL_ENTRIES, 'index.js': sentry })).toEqual([
      expect.stringContaining('loads @sentry/electron/preload-namespaced'),
    ])
    expect(
      failuresOf({ ...ALL_ENTRIES, [BROWSER_PREVIEW_PAGE_PRELOAD_FILE_NAME]: sentry }),
    ).toEqual([expect.stringContaining('loads @sentry/electron/preload-namespaced')])
  })

  it('refuses a shared chunk and the require that loads it', () => {
    expect(
      failuresOf({
        ...ALL_ENTRIES,
        [BROWSER_PREVIEW_PAGE_PRELOAD_FILE_NAME]: `${SELF_CONTAINED}require("./shared-Bc12.js");`,
        'shared-Bc12.js': SELF_CONTAINED,
      }),
    ).toEqual([
      expect.stringContaining('out/preload/shared-Bc12.js is not a preload entry'),
      expect.stringContaining(
        `out/preload/${BROWSER_PREVIEW_PAGE_PRELOAD_FILE_NAME} loads ./shared-Bc12.js`,
      ),
    ])
  })

  it('refuses a bundled-out package and a missing entry', () => {
    const { [BROWSER_PREVIEW_PICTURE_IN_PICTURE_PRELOAD_FILE_NAME]: _missing, ...rest } =
      ALL_ENTRIES
    expect(failuresOf({ ...rest, 'index.js': `${SELF_CONTAINED}require("node:path");` })).toEqual([
      `out/preload/${BROWSER_PREVIEW_PICTURE_IN_PICTURE_PRELOAD_FILE_NAME} is missing.`,
      expect.stringContaining('out/preload/index.js loads node:path'),
    ])
  })
})
