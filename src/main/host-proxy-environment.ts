/**
 * The proxy everything OpenWaggle sends goes through (ADR 0107). Pi's `httpProxy` setting, which
 * Settings > Connections writes, wins; with it empty the Host follows `HTTPS_PROXY`,
 * `HTTP_PROXY` and `NO_PROXY` from the environment the login shell gave it. A proxy from the
 * setting is written into the environment as those variables, so the commands the Host starts
 * (git, gh, glab, the Run's shell, package installs) use it too; the user's own values are kept
 * and come back when the setting is cleared, the way `pi-package-directory-environment.ts` keeps
 * `PI_PACKAGE_DIR`.
 */

export const PROXY_VARIABLES = [
  'HTTPS_PROXY',
  'https_proxy',
  'HTTP_PROXY',
  'http_proxy',
  'NO_PROXY',
  'no_proxy',
] as const

type ProxyVariable = (typeof PROXY_VARIABLES)[number]
type ProxyVariableValues = Partial<Record<ProxyVariable, string>>
type Environment = Readonly<Record<string, string | undefined>>

/** Where the proxy in use came from: Pi's `httpProxy` setting or the environment's variables. */
export type HostProxySource = 'settings' | 'environment'

/** A proxy the Host sends through. An empty address sends that scheme's requests direct. */
export interface HostProxy {
  readonly source: HostProxySource
  readonly httpProxy: string
  readonly httpsProxy: string
  /** The hosts reached directly, `NO_PROXY` syntax, loopback always among them. */
  readonly noProxy: string
}

export interface ResolvedHostProxy {
  readonly proxy: HostProxy | null
  /** Why a proxy address that is set cannot be used; it names the proxy, credentials hidden. */
  readonly problem: string | null
}

/** Loopback always goes direct, as in Chromium: a dev server or a local model is never proxied. */
const LOOPBACK_HOSTS = ['localhost', '127.0.0.1', '::1'] as const
const CREDENTIALS_SHOWN_AS = '***'
const NONE: ResolvedHostProxy = { proxy: null, problem: null }

/** A proxy address as the person may type it: `proxy:8080` means `http://proxy:8080`. */
export function normalizeProxyAddress(address: string) {
  const trimmed = address.trim()
  return trimmed.length === 0 || trimmed.includes('://') ? trimmed : `http://${trimmed}`
}

/** The address with any user name and password replaced, for logs, errors and Settings. */
export function redactProxyAddress(address: string) {
  if (!URL.canParse(address)) {
    return address.replace(/^(.*\/\/)?[^/@]*@/u, `$1${CREDENTIALS_SHOWN_AS}@`)
  }
  const url = new URL(address)
  if (url.username === '' && url.password === '') return address
  url.username = CREDENTIALS_SHOWN_AS
  url.password = ''
  const shown = url.toString()
  return address.endsWith('/') ? shown : shown.replace(/\/$/u, '')
}

/** Why `address` cannot be a proxy, naming it with its credentials hidden; null when it can. */
export function proxyAddressProblem(address: string) {
  const shown = redactProxyAddress(address)
  if (!URL.canParse(address)) {
    return `The proxy address ${shown} is not a URL. Enter one such as http://proxy.example.com:8080.`
  }
  const url = new URL(address)
  if (url.protocol !== 'http:' && url.protocol !== 'https:') {
    return `The proxy ${shown} uses ${url.protocol.slice(0, -1)}. OpenWaggle supports http and https proxies.`
  }
  return url.hostname === '' ? `The proxy address ${shown} names no host.` : null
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

/** What this module wrote into the environment, and the user's own values it replaced. */
let written: ProxyVariableValues = {}
let replaced: ProxyVariableValues = {}

/** The environment's proxy variables as the user set them, without what this module wrote. */
function userValues(environment: Environment) {
  const values: ProxyVariableValues = {}
  for (const name of PROXY_VARIABLES) {
    const current = environment[name]
    const user = written[name] !== undefined && current === written[name] ? replaced[name] : current
    if (user !== undefined) values[name] = user
  }
  return values
}

/**
 * Resolves the proxy for `setting` and the user's variables in `environment`, and writes the
 * setting's proxy into `environment`, or the user's own values back when there is none.
 */
export function applyHostProxyEnvironmentTo(
  setting: string | undefined,
  environment: Record<string, string | undefined>,
) {
  const user = userValues(environment)
  const result = resolveHostProxy(setting, user)
  const next = settingVariables(result.proxy)
  for (const name of PROXY_VARIABLES) {
    const value = next[name] ?? user[name]
    if (value === undefined) Reflect.deleteProperty(environment, name)
    else environment[name] = value
  }
  written = next
  replaced = user
  return result
}

/**
 * `environment` with the user's own proxy variables in place of the ones the setting wrote, for a
 * process that reads the setting itself: the Session Host the desktop app starts.
 */
export function withUserProxyEnvironment<V extends string | undefined>(
  environment: Readonly<Record<string, V>>,
) {
  const result: Record<string, V | string> = { ...environment }
  for (const name of PROXY_VARIABLES) {
    if (written[name] === undefined || environment[name] !== written[name]) continue
    const user = replaced[name]
    if (user === undefined) Reflect.deleteProperty(result, name)
    else result[name] = user
  }
  return result
}
