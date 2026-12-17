import os from 'node:os'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { makeAsyncContext } from '../async-context'
import { constantTimeEqual, hmacSha256, sha256, sha256Hasher } from '../hashing'
import { loadCommonJsFile, resolvePackage } from '../package-resolution'
import {
  homeDirectory,
  hostName,
  networkAddresses,
  pathListDelimiter,
  processCredentials,
  signalNumber,
  temporaryDirectory,
} from '../platform-info'
import { randomBytes, randomToken } from '../random'

const ABC_SHA256_HEX = 'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad'
// RFC 4231, test case 2.
const JEFE_HMAC_SHA256_HEX = '5bdcc146bf60754e6a042426089575c75a003f089d2739839dec58b964ec3843'

describe('platform adapter: hashing', () => {
  it.each([
    ['hex', ABC_SHA256_HEX],
    ['base64', 'ungWv48Bz+pBQUDeXa4iI7ADYaOWF3qctBD/YfIAFa0='],
    ['base64url', 'ungWv48Bz-pBQUDeXa4iI7ADYaOWF3qctBD_YfIAFa0'],
  ] as const)('digests SHA-256 as %s', (encoding, expected) => {
    expect(sha256('abc', encoding)).toBe(expected)
    expect(sha256(new TextEncoder().encode('abc'), encoding)).toBe(expected)
  })

  it('digests input fed in parts as one SHA-256', () => {
    expect(
      sha256Hasher().update('a').update(new TextEncoder().encode('b')).update('c').digest('hex'),
    ).toBe(ABC_SHA256_HEX)
  })

  it('computes HMAC-SHA-256', () => {
    const key = new TextEncoder().encode('Jefe')
    expect(hmacSha256(key, 'what do ya want for nothing?', 'hex')).toBe(JEFE_HMAC_SHA256_HEX)
  })

  // Node's timingSafeEqual throws on inputs of different lengths; callers get false instead.
  it.each([
    ['abc', 'abc', true],
    ['abc', 'abd', false],
    ['abc', 'abcd', false],
    ['', '', true],
  ])('compares %j and %j in constant time', (a, b, equal) => {
    expect(constantTimeEqual(a, b)).toBe(equal)
    expect(constantTimeEqual(new TextEncoder().encode(a), b)).toBe(equal)
  })
})

describe('platform adapter: random values', () => {
  it('makes random bytes and base64url tokens of the asked size', () => {
    expect(randomBytes(32)).toHaveLength(32)
    expect(randomToken(16)).toMatch(/^[A-Za-z0-9_-]{22}$/u)
    expect(randomToken(16)).not.toBe(randomToken(16))
  })
})

describe('platform adapter: platform info', () => {
  it('reads the home and temporary folders when asked', () => {
    expect(homeDirectory()).toBe(os.homedir())
    expect(temporaryDirectory()).toBe(os.tmpdir())
  })

  it("separates PATH-like lists as this system's path module does", () => {
    expect(pathListDelimiter()).toBe(path.delimiter)
  })

  it('names this machine and every address of its interfaces', () => {
    const addresses = Object.values(os.networkInterfaces()).flatMap((list) =>
      (list ?? []).map((address) => address.address),
    )
    expect(hostName()).toBe(os.hostname())
    expect(networkAddresses()).toEqual(addresses)
    expect(networkAddresses()).toContain('127.0.0.1')
  })

  // macOS and Linux: Windows has no POSIX user and group ids, and the adapter answers undefined.
  it.skipIf(process.platform === 'win32')(
    'names the effective user, group and groups this process opens files as',
    () => {
      expect(processCredentials()).toEqual({
        uid: process.geteuid?.(),
        gid: process.getegid?.(),
        groups: process.getgroups?.(),
      })
    },
  )

  it('names the signal numbers of this system', () => {
    expect(signalNumber('SIGKILL')).toBe(os.constants.signals.SIGKILL)
    expect(signalNumber('SIGHUP')).toBe(os.constants.signals.SIGHUP)
  })
})

describe('platform adapter: package resolution', () => {
  it('resolves an installed package and loads a file as code in another file would', () => {
    const resolved = resolvePackage('effect/package.json', __filename)
    expect(path.basename(resolved)).toBe('package.json')
    const manifest = loadCommonJsFile(resolved, __filename)
    expect(manifest).toMatchObject({ name: 'effect' })
  })
})

describe('platform adapter: async context', () => {
  it('follows Promise work inside run and is empty outside', async () => {
    const context = makeAsyncContext<string>()
    expect(context.get()).toBeUndefined()

    const seen = await context.run('outer', async () => {
      await new Promise((resolve) => setTimeout(resolve, 1))
      const inner = await context.run('inner', async () => {
        await Promise.resolve()
        return context.get()
      })
      return [context.get(), inner]
    })

    expect(seen).toEqual(['outer', 'inner'])
    expect(context.get()).toBeUndefined()
  })
})
