import {
  type Environment,
  type HostProxy,
  PROXY_VARIABLES,
  type ProxyVariableValues,
  recordProxyEnvironment,
  userProxyVariables,
} from '../../host-proxy-environment'

/**
 * How the network proxy module reads a proxy (ADR 0107): Pi's `httpProxy` setting wins; with it
 * empty, `HTTPS_PROXY`, `HTTP_PROXY` and `NO_PROXY` from the environment the login shell gave the
 * process, a lowercase variable before its uppercase form, as curl and undici read them.
 */

type ProxyVariable = (typeof PROXY_VARIABLES)[number]

export interface ResolvedHostProxy {
  readonly proxy: HostProxy | null
  /** Why a proxy address that is set cannot be used; it names the proxy, credentials hidden. */
  readonly problem: string | null
}

/** Loopback always goes direct, as in Chromium: a dev server or a local model is never proxied. */
const LOOPBACK_HOSTS = ['localhost', '127.0.0.1', '::1'] as const
const CREDENTIALS_SHOWN_AS = '***'
/** What stands for an address that is not valid where an address is shown. */
export const INVALID_ADDRESS_SHOWN = '(not a valid proxy address)'
const NONE: ResolvedHostProxy = { proxy: null, problem: null }

/** A proxy address as the person may type it: `proxy:8080` means `http://proxy:8080`. */
export function normalizeProxyAddress(address: string) {
  const trimmed = address.trim()
  return trimmed.length === 0 || trimmed.includes('://') ? trimmed : `http://${trimmed}`
}

/**
 * The message for an address that does not parse, or has a path: a password typed with an
 * unencoded `/`, `#` or `?` makes one, so it shows no part of the address.
 */
const INVALID_ADDRESS =
  'This is not a valid proxy address. One looks like http://user:password@host:port, with @, /, #, ? and % in a password written as %40, %2F, %23, %3F and %25.'

/** A proxy address with nothing after its host, which only then is a valid one. */
function parsedProxyAddress(address: string) {
  if (!URL.canParse(address)) return null
  const url = new URL(address)
  const bare = (url.pathname === '/' || url.pathname === '') && url.search === '' && url.hash === ''
  return bare ? url : null
}

/**
 * The address as logs, errors and Settings show it: scheme and host, any user name and password
 * replaced; null for one that is not valid, which is never shown, since part of a password may be
 * anywhere in it.
 */
export function redactProxyAddress(address: string) {
  const url = parsedProxyAddress(address)
  if (url === null) return null
  const credentials = url.username === '' && url.password === '' ? '' : `${CREDENTIALS_SHOWN_AS}@`
  return `${url.protocol}//${credentials}${url.host}`
}

/** Whether `value` is valid percent-encoding, as undici and Chromium decode a user name and password. */
function decodes(value: string) {
  try {
    decodeURIComponent(value)
    return true
  } catch {
    return false
  }
}

/** Why `address` cannot be a proxy, naming it with its credentials hidden; null when it can. */
export function proxyAddressProblem(address: string) {
  const url = parsedProxyAddress(address)
  if (url === null) return INVALID_ADDRESS
  const shown = redactProxyAddress(address)
  if (!decodes(url.username) || !decodes(url.password)) {
    return `The user name or password of the proxy ${shown} has a % that starts no %XX escape. Write % as %25.`
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') {
    return `The proxy ${shown} uses ${url.protocol.slice(0, -1)}. OpenWaggle supports http and https proxies.`
  }
  if (url.hostname === '') return `The proxy address ${shown} names no host.`
  // Chromium's proxy rules separate entries with ; and , and name a scheme with =.
  return /[;,=]/u.test(url.hostname)
    ? `The proxy address ${shown} has a ;, , or = in its host, which no proxy host has.`
    : null
}

function variable(environment: Environment, lower: ProxyVariable, upper: ProxyVariable) {
  return environment[lower]?.trim() || environment[upper]?.trim() || ''
}

function withLoopback(noProxy: string) {
  const entries = noProxy.split(/[,\s]+/u).filter((entry) => entry.length > 0)
  return [...new Set([...entries, ...LOOPBACK_HOSTS])].join(',')
}

function resolved(proxy: HostProxy, addresses: readonly string[]) {
  const problem = addresses.map(proxyAddressProblem).find((found) => found !== null) ?? null
  const result: ResolvedHostProxy = problem === null ? { proxy, problem } : { proxy: null, problem }
  return result
}

/** The proxy for Pi's `httpProxy` setting, else for the environment's variables; null for none. */
export function resolveHostProxy(setting: string | undefined, environment: Environment) {
  const noProxy = withLoopback(variable(environment, 'no_proxy', 'NO_PROXY'))
  const address = normalizeProxyAddress(setting ?? '')
  if (address !== '') {
    return resolved({ source: 'settings', httpProxy: address, httpsProxy: address, noProxy }, [
      address,
    ])
  }
  const httpProxy = normalizeProxyAddress(variable(environment, 'http_proxy', 'HTTP_PROXY'))
  const httpsProxy =
    normalizeProxyAddress(variable(environment, 'https_proxy', 'HTTPS_PROXY')) || httpProxy
  if (httpsProxy === '') return NONE
  const addresses = [httpProxy, httpsProxy].filter((value) => value !== '')
  return resolved({ source: 'environment', httpProxy, httpsProxy, noProxy }, addresses)
}

/** The variables a proxy from the setting writes; one from the environment writes none. */
function settingVariables(proxy: HostProxy | null) {
  const variables: ProxyVariableValues = {}
  if (proxy?.source !== 'settings') return variables
  const address = proxy.httpsProxy
  return {
    HTTPS_PROXY: address,
    https_proxy: address,
    HTTP_PROXY: address,
    http_proxy: address,
    NO_PROXY: proxy.noProxy,
    no_proxy: proxy.noProxy,
  } satisfies ProxyVariableValues
}

/**
 * Resolves the proxy for `setting` and the user's variables in `environment`, and writes the
 * setting's proxy into `environment`, or the user's own values back when there is none.
 */
export function applyHostProxyEnvironmentTo(
  setting: string | undefined,
  environment: Record<string, string | undefined>,
) {
  const user = userProxyVariables(environment)
  const result = resolveHostProxy(setting, user)
  const next = settingVariables(result.proxy)
  for (const name of PROXY_VARIABLES) {
    const value = next[name] ?? user[name]
    if (value === undefined) Reflect.deleteProperty(environment, name)
    else environment[name] = value
  }
  recordProxyEnvironment(next, user)
  return result
}
