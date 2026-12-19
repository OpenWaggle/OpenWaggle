import remarkParse from 'remark-parse'
import { unified } from 'unified'
import { describe, expect, it } from 'vitest'
import { loadJsZip, loadZipArchive } from '../jszip/jszip'
import { parseMarkdown } from '../markdown-parser/markdown-parser'
import { loadPlist } from '../plist/plist'
import { parseToml } from '../toml/toml'
import { loadYauzl } from '../yauzl/yauzl'

// Unbuilt, as under test, each loader imports its package; a built app requires the file the main
// build emits instead (scripts/__tests__/file-format-lazy-modules.integration.test.ts).
describe('the file format loaders', () => {
  it('load the plist parser once and parse an XML property list with it', async () => {
    const plist = await loadPlist()

    expect(await loadPlist()).toBe(plist)
    expect(
      plist.parse('<plist version="1.0"><dict><key>name</key><string>x</string></dict></plist>'),
    ).toEqual({ name: 'x' })
  })

  it('load JSZip once, as the class the archive code constructs', async () => {
    const JSZip = await loadJsZip()
    const zip = new JSZip()
    zip.file('a.txt', 'a')

    expect(await loadJsZip()).toBe(JSZip)
    const archive = await loadZipArchive(await zip.generateAsync({ type: 'uint8array' }))
    expect(await archive.file('a.txt')?.async('string')).toBe('a')
  })

  it('parse Markdown synchronously to the tree remark makes', () => {
    const text = '![shot](/tmp/a.png) [ref][r]\n\n[r]: https://example.com'

    expect(parseMarkdown(text)).toEqual(unified().use(remarkParse).parse(text))
  })

  it('load yauzl once and open an archive with it', async () => {
    const JSZip = await loadJsZip()
    const zip = new JSZip()
    zip.file('a.txt', 'a')
    const yauzl = await loadYauzl()

    expect(await loadYauzl()).toBe(yauzl)
    const archive = await yauzl.fromBufferPromise(await zip.generateAsync({ type: 'nodebuffer' }), {
      lazyEntries: true,
    })
    const names: string[] = []
    for await (const entry of archive.eachEntry()) names.push(entry.fileName)
    archive.close()
    expect(names).toEqual(['a.txt'])
  })

  it('parse TOML with the package, failing invalid TOML with its error', async () => {
    await expect(
      parseToml('[tool.hatch.envs.default.scripts]\ntest = "pytest"\n'),
    ).resolves.toEqual({
      tool: { hatch: { envs: { default: { scripts: { test: 'pytest' } } } } },
    })
    await expect(parseToml('[tool\n')).rejects.toThrow(/TOML/u)
  })
})
