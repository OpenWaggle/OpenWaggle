import { describe, expect, it } from 'vitest'
import {
  assertProvidersEnvelope,
  assertSetupProbedSystemd,
  parseTarballName,
} from '../standalone-install-smoke'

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

describe('standalone-install-smoke setup service probe', () => {
  const unavailable = JSON.stringify({ command: 'setup', result: { service: 'unavailable' } })

  it('passes when setup ran systemctl through its process runner and found no user manager', () => {
    expect(() => assertSetupProbedSystemd(unavailable, '--user show-environment\n')).not.toThrow()
  })

  it.each([
    [
      'systemctl never ran',
      unavailable,
      '',
      'openwaggle setup never ran systemctl --user show-environment',
    ],
    [
      'setup reported another service outcome',
      JSON.stringify({ command: 'setup', result: { service: 'skipped' } }),
      '--user show-environment\n',
      "Expected openwaggle setup to report service 'unavailable'",
    ],
    [
      'setup printed something other than JSON',
      'Error: setup failed\n',
      '--user show-environment\n',
      'openwaggle setup --json printed no JSON: Error: setup failed',
    ],
  ])('fails when %s', (_name, stdout, calls, message) => {
    expect(() => assertSetupProbedSystemd(stdout, calls)).toThrow(message)
  })
})

describe('standalone-install-smoke providers list output', () => {
  it('passes a providers list envelope with providers', () => {
    const stdout = JSON.stringify({ command: 'providers list', result: { providers: [{}] } })

    expect(() => assertProvidersEnvelope(stdout)).not.toThrow()
  })

  it('fails with the stdout when providers list printed something other than JSON', () => {
    expect(() => assertProvidersEnvelope('Error: no providers\n')).toThrow(
      'openwaggle providers list --json printed no JSON: Error: no providers',
    )
  })
})
