import { describe, expect, it } from 'vitest'
import { reproducibleTarArgs, sourceDateEpoch } from '../standalone-host-tar'

describe('standalone Host tarball reproducibility', () => {
  it('packs name-sorted, root-owned entries at one fixed time with a timestamp-free gzip', () => {
    const args = reproducibleTarArgs({
      tarballPath: '/out/openwaggle-host-1.0.0-linux-x64.tar.gz.part',
      stagingDirectory: '/staging',
      rootName: 'openwaggle-host-1.0.0-linux-x64',
      mtimeEpochSeconds: 1_766_000_000,
    })
    expect(args).toEqual(
      expect.arrayContaining([
        '--sort=name',
        '--owner=0',
        '--group=0',
        '--numeric-owner',
        '--mtime=@1766000000',
        '--use-compress-program=gzip -n -9',
      ]),
    )
    // The archive holds only the root directory, so the private Node archive beside it in
    // staging never ships.
    expect(args.slice(-5)).toEqual([
      '-cf',
      '/out/openwaggle-host-1.0.0-linux-x64.tar.gz.part',
      '-C',
      '/staging',
      'openwaggle-host-1.0.0-linux-x64',
    ])
    expect(args).not.toContain('-czf')
  })

  it('takes SOURCE_DATE_EPOCH when set, else the commit time, and refuses anything else', () => {
    expect(sourceDateEpoch('1700000000', '1766000000\n')).toBe(1_700_000_000)
    expect(sourceDateEpoch(undefined, '1766000000\n')).toBe(1_766_000_000)
    expect(sourceDateEpoch('  ', '1766000000')).toBe(1_766_000_000)
    expect(() => sourceDateEpoch('yesterday', '1766000000')).toThrow(/Unix time/u)
    expect(() => sourceDateEpoch(undefined, '')).toThrow(/Unix time/u)
  })
})
