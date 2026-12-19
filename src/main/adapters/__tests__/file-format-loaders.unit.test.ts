import { describe, expect, it } from 'vitest'
import { loadJsZip, loadZipArchive } from '../jszip/jszip'
import { loadPlist } from '../plist/plist'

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
})
