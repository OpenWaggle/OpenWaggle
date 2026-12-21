import { describe, expect, it } from 'vitest'
import { parseTarballSmokeArgs, profileProblem } from '../standalone-tarball-profile'

describe('standalone tarball smoke Build channel', () => {
  it('requires the tarball and the expected channel, so no run skips the check', () => {
    expect(parseTarballSmokeArgs(['dist/h.tar.gz', '--expect-channel', 'beta'])).toEqual({
      tarballPath: 'dist/h.tar.gz',
      expectedChannel: 'beta',
    })
    expect(parseTarballSmokeArgs(['--expect-channel', 'dev', '--', 'h.tar.gz'])).toEqual({
      tarballPath: 'h.tar.gz',
      expectedChannel: 'dev',
    })
    for (const args of [
      ['h.tar.gz'],
      ['h.tar.gz', '--expect-channel'],
      ['h.tar.gz', '--expect-channel', 'nightly'],
      ['a.tar.gz', 'b.tar.gz', '--expect-channel', 'stable'],
      ['--expect-channel', 'stable'],
    ]) {
      expect(() => parseTarballSmokeArgs(args)).toThrow(/Usage/u)
    }
  })

  it('accepts only the released profile for a release channel and only a dev profile for dev', () => {
    expect(profileProblem(['openwaggle'], 'stable')).toBeNull()
    expect(profileProblem(['openwaggle', 'pulse'], 'rc')).toBeNull()
    expect(profileProblem(['OpenWaggle Dev (local)'], 'dev')).toBeNull()
    expect(profileProblem(['OpenWaggle Dev (local)'], 'stable')).toContain(
      'Was the bundle built without OPENWAGGLE_RELEASE_CHANNEL?',
    )
    expect(profileProblem([], 'beta')).toContain('found nothing')
    expect(profileProblem(['openwaggle'], 'dev')).toContain("expected a dev build's")
    expect(profileProblem(['openwaggle', 'OpenWaggle Dev (x)'], 'stable')).not.toBeNull()
  })
})
