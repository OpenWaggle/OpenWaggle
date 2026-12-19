import { mkdir, mkdtemp, rm } from 'node:fs/promises'
import { createRequire } from 'node:module'
import path from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { loadJsZipModule } from '../../src/main/adapters/jszip/jszip-module'
import { JSZIP_MODULE_FILE_NAME } from '../../src/main/adapters/jszip/jszip-module-file'
import { loadPlistModule } from '../../src/main/adapters/plist/plist-module'
import { PLIST_MODULE_FILE_NAME } from '../../src/main/adapters/plist/plist-module-file'
import { FILE_FORMAT_LAZY_MODULES } from '../vite/file-format-lazy-modules'
import { buildMainLazyModules, MAIN_LAZY_MODULES } from '../vite/main-lazy-modules'

/**
 * The plist and JSZip files as the main build emits them (scripts/vite/file-format-lazy-modules.ts),
 * loaded by their loaders. Built inside the checkout, as beside the main bundle.
 */
let outDir = ''

const NODE = {
  requireFile: createRequire(import.meta.url),
  flushCompileCache: () => undefined,
  defer: () => undefined,
}

beforeAll(async () => {
  await mkdir(path.resolve('.tmp'), { recursive: true })
  outDir = await mkdtemp(path.resolve('.tmp', 'file-format-lazy-modules-'))
  await buildMainLazyModules(FILE_FORMAT_LAZY_MODULES, outDir, {})
}, 120_000)

afterAll(async () => {
  await rm(outDir, { recursive: true, force: true })
})

const TEXTMATE_PLIST = `<?xml version="1.0" encoding="UTF-8"?>
<plist version="1.0">
<dict>
  <key>scopeName</key>
  <string>source.example</string>
  <key>patterns</key>
  <array>
    <dict>
      <key>match</key>
      <string>\\bexample\\b</string>
    </dict>
  </array>
</dict>
</plist>`

describe('the file format lazy modules', () => {
  it('are main lazy modules, each emitted to the file its loader requires', () => {
    expect(FILE_FORMAT_LAZY_MODULES.map((module) => module.fileName)).toEqual([
      PLIST_MODULE_FILE_NAME,
      JSZIP_MODULE_FILE_NAME,
    ])
    expect(MAIN_LAZY_MODULES).toEqual(expect.arrayContaining([...FILE_FORMAT_LAZY_MODULES]))
  })

  it('parses a TextMate plist through the plist file', () => {
    const { parse } = loadPlistModule(path.join(outDir, PLIST_MODULE_FILE_NAME), NODE)

    expect(parse(TEXTMATE_PLIST)).toEqual({
      scopeName: 'source.example',
      patterns: [{ match: '\\bexample\\b' }],
    })
  })

  it('writes a deflated archive and reads it back through the JSZip file', async () => {
    const { JSZip } = loadJsZipModule(path.join(outDir, JSZIP_MODULE_FILE_NAME), NODE)
    const zip = new JSZip()
    zip.file('extension/package.json', '{"name":"example"}')
    const archive = await zip.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE' })

    const read = await JSZip.loadAsync(archive)

    expect(Object.keys(read.files)).toEqual(['extension/', 'extension/package.json'])
    expect(await read.file('extension/package.json')?.async('string')).toBe('{"name":"example"}')
  })

  it('refuses a file that is not the module the build emits', () => {
    expect(() => loadPlistModule(path.join(outDir, JSZIP_MODULE_FILE_NAME), NODE)).toThrow(
      'is not the plist module the main build emits',
    )
    expect(() => loadJsZipModule(path.join(outDir, PLIST_MODULE_FILE_NAME), NODE)).toThrow(
      'is not the JSZip module the main build emits',
    )
  })
})
