import { describe, expect, it } from 'vitest'
import { asarUnpackedPath } from '../asar-unpacked-path'

// The MCP package-runner probe runs under the user's Node, which cannot read inside app.asar.
describe('asarUnpackedPath', () => {
  it.each([
    [
      '/Applications/OpenWaggle.app/Contents/Resources/app.asar/out/main/probe.cjs',
      '/Applications/OpenWaggle.app/Contents/Resources/app.asar.unpacked/out/main/probe.cjs',
    ],
    [
      'C:\\Program Files\\OpenWaggle\\resources\\app.asar\\out\\main\\probe.cjs',
      'C:\\Program Files\\OpenWaggle\\resources\\app.asar.unpacked\\out\\main\\probe.cjs',
    ],
    ['/work/OpenWaggle/out/main/probe.cjs', '/work/OpenWaggle/out/main/probe.cjs'],
    ['/work/app.asar.unpacked/out/main/probe.cjs', '/work/app.asar.unpacked/out/main/probe.cjs'],
  ])('names the unpacked copy of %s', (file, unpacked) => {
    expect(asarUnpackedPath(file)).toBe(unpacked)
  })
})
