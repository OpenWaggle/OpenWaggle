import { describe, expect, it } from 'vitest'
import { proxyAddressProblem, redactProxyAddress, resolveHostProxy } from '../host-proxy-resolve'

/** Addresses whose password was typed without percent-encoding, and one that hides in a path. */
const ADDRESSES = [
  'http://ana:S3cr/Et9@proxy.example:8080',
  'http://ana:S3cr@Et9@proxy.example:8080',
  'http://ana:S3cr#Et9@proxy.example:8080',
  'http://ana:S3cr?Et9@proxy.example:8080',
  'http://ana:S3cr%Et9@proxy.example:8080',
  'http://ana:1234/S3crEt9@proxy.example',
]
const INVALID =
  'This is not a valid proxy address. One looks like http://user:password@host:port, with @, /, #, ? and % in a password written as %40, %2F, %23, %3F and %25.'

describe('a proxy address whose password is typed as is', () => {
  it.each(ADDRESSES)('shows no part of the password of %s', (address) => {
    const shown = JSON.stringify([
      redactProxyAddress(address),
      proxyAddressProblem(address),
      resolveHostProxy(address, {}).problem,
      resolveHostProxy(undefined, { HTTPS_PROXY: address }).problem,
    ])

    expect(shown).not.toMatch(/S3cr|Et9/u)
  })

  it.each([ADDRESSES[0], ADDRESSES[2], ADDRESSES[3], ADDRESSES[5]])(
    'refuses %s as an address that is not valid, and shows none of it',
    (address = '') => {
      expect(redactProxyAddress(address)).toBeNull()
      expect(proxyAddressProblem(address)).toBe(INVALID)
      expect(resolveHostProxy(undefined, { HTTP_PROXY: address })).toEqual({
        proxy: null,
        problem: INVALID,
      })
    },
  )

  it('refuses credentials with a % that starts no escape, and shows none of them', () => {
    const problem =
      'The user name or password of the proxy http://***@proxy.example:8080 has a % that starts no %XX escape. Write % as %25.'

    expect(proxyAddressProblem(ADDRESSES[4] ?? '')).toBe(problem)
    expect(proxyAddressProblem('http://S3cr%zz:Et9@proxy.example:8080')).toBe(problem)
    expect(resolveHostProxy(ADDRESSES[4], {})).toEqual({ proxy: null, problem })
  })

  it('shows an address that parses with its credentials hidden, and nothing after its host', () => {
    expect(redactProxyAddress(ADDRESSES[1] ?? '')).toBe('http://***@proxy.example:8080')
    expect(redactProxyAddress('http://proxy.example:8080/')).toBe('http://proxy.example:8080')
    expect(redactProxyAddress('https://proxy.example')).toBe('https://proxy.example')
  })
})

// Chromium's proxy rules separate entries with ';' and ',' and name a scheme with '='.
describe('a proxy host that would change Chromium’s rules', () => {
  it.each(['http://a;https=evil:3128', 'http://a,b:3128', 'http://a=b:3128'])(
    'refuses %s',
    (address) => {
      expect(proxyAddressProblem(address)).toBe(
        `The proxy address ${redactProxyAddress(address) ?? ''} has a ;, , or = in its host, which no proxy host has.`,
      )
    },
  )

  it('refuses http://a,direct://:8080 as an address that is not valid', () => {
    expect(proxyAddressProblem('http://a,direct://:8080')).toBe(INVALID)
  })
})
