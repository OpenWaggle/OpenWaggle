import * as Result from 'effect/Result'
import { ipv6FromString, scopedIpv6LiteralFromString } from 'effect/net/NetAddress'
import { BROWSER_IMPORT_LIMITS } from '@shared/types/browser-import'

export type ImportedCookieSameSite = 'unspecified' | 'no_restriction' | 'lax' | 'strict'

export interface ImportedBrowserCookie {
  readonly url: string
  readonly name: string
  readonly value: string
  readonly domain?: string
  readonly path: string
  readonly secure: boolean
  readonly httpOnly: boolean
  readonly expirationDate?: number
  readonly sameSite: ImportedCookieSameSite
}

export interface BrowserCookieReadResult {
  readonly cookies: readonly ImportedBrowserCookie[]
  readonly skipped: number
  readonly skippedDomains: readonly string[]
}

export function bareCookieHost(host: string) {
  return host.startsWith('.') ? host.slice(1) : host
}

/**
 * An IPv6 address, with or without a zone (`fe80::1%en0`), as Node's `isIP` reads one. Only a
 * host with a colon is parsed: a failed parse builds an error with a stack, which cost about
 * 0.3 ms per cookie on an import of thousands of ordinary host names.
 */
function isIpv6(host: string) {
  return (
    host.includes(':') &&
    (Result.isSuccess(ipv6FromString(host)) || Result.isSuccess(scopedIpv6LiteralFromString(host)))
  )
}

function urlAuthority(host: string) {
  const bareHost = bareCookieHost(host)
  return isIpv6(bareHost) ? `[${bareHost}]` : bareHost
}

export function cookieScope(host: string, cookiePath: string, secure: boolean) {
  if (
    host.length === 0 ||
    host.length > BROWSER_IMPORT_LIMITS.STRING_LENGTH ||
    cookiePath.length === 0 ||
    cookiePath.length > BROWSER_IMPORT_LIMITS.STRING_LENGTH ||
    !cookiePath.startsWith('/') ||
    containsCookieControl(host) ||
    containsCookieControl(cookiePath)
  ) {
    return null
  }
  try {
    const url = new URL(`${secure ? 'https' : 'http'}://${urlAuthority(host)}${cookiePath}`)
    if (url.hostname.length === 0) return null
    return {
      url: url.href,
      ...(host.startsWith('.') ? { domain: host } : {}),
    }
  } catch {
    return null
  }
}

export function boundedSkippedDomains(domains: Iterable<string>) {
  return [...new Set(domains)]
    .filter((domain) => domain.length > 0)
    .slice(0, BROWSER_IMPORT_LIMITS.SKIPPED_DOMAINS)
}

export function validCookieText(value: string) {
  return value.length <= BROWSER_IMPORT_LIMITS.STRING_LENGTH && !containsCookieControl(value)
}

function containsCookieControl(value: string) {
  return value.includes('\0') || value.includes('\r') || value.includes('\n')
}
