import { describe, expect, it } from 'vitest'
import { parseTarballName } from '../standalone-install-smoke'

describe('standalone-install-smoke tarball name parsing', () => {
  it('extracts version and architecture for Linux x64 and arm64 Host tarballs', () => {
    expect(parseTarballName('/tmp/openwaggle-host-1.0.0-beta.58-linux-x64.tar.gz')).toEqual({
      fileName: 'openwaggle-host-1.0.0-beta.58-linux-x64.tar.gz',
      version: '1.0.0-beta.58',
      arch: 'x64',
    })
    expect(parseTarballName('openwaggle-host-1.0.0-linux-arm64.tar.gz')).toEqual({
      fileName: 'openwaggle-host-1.0.0-linux-arm64.tar.gz',
      version: '1.0.0',
      arch: 'arm64',
    })
  })

  it('rejects non-Host tarball filenames', () => {
    expect(() => parseTarballName('openwaggle-1.0.0-x86_64.AppImage')).toThrow(
      'Unexpected standalone Host tarball name',
    )
  })
})
