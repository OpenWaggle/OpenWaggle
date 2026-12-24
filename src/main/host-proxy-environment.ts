/**
 * What every process keeps of the Host's proxy (ADR 0107) while the network proxy module
 * (adapters/network-proxy/network-proxy-module.ts) is not loaded: the variables a proxy is read
 * from, whether one is set at all, and what the module wrote into the environment. A proxy from
 * Pi's `httpProxy` setting is written there as those variables, so the commands the Host starts
 * use it too; the user's own values are kept and come back when the setting is cleared.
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
export type ProxyVariableValues = Partial<Record<ProxyVariable, string>>
export type Environment = Readonly<Record<string, string | undefined>>

/** A proxy the Host sends through. An empty address sends that scheme's requests direct. */
export interface HostProxy {
  /** Where it came from: Pi's `httpProxy` setting or the environment's variables. */
  readonly source: 'settings' | 'environment'
  readonly httpProxy: string
  readonly httpsProxy: string
  /** The hosts reached directly, `NO_PROXY` syntax, loopback always among them. */
  readonly noProxy: string
}

/** What the network proxy module wrote into the environment, and the user's values it replaced. */
let written: ProxyVariableValues = {}
let replaced: ProxyVariableValues = {}

/** Records what the network proxy module wrote and the user's values it replaced. */
export function recordProxyEnvironment(next: ProxyVariableValues, user: ProxyVariableValues) {
  written = next
  replaced = user
}

/** The environment's proxy variables as the user set them, without what the module wrote. */
export function userProxyVariables(environment: Environment) {
  const values: ProxyVariableValues = {}
  for (const name of PROXY_VARIABLES) {
    const current = environment[name]
    const user = written[name] !== undefined && current === written[name] ? replaced[name] : current
    if (user !== undefined) values[name] = user
  }
  return values
}

/**
 * Whether a proxy is set in Pi's `httpProxy` setting or the environment, which decides whether the
 * network proxy module loads at all.
 */
export function proxyIsSet(setting: string | undefined, environment: Environment) {
  const user = userProxyVariables(environment)
  return [setting, user.HTTPS_PROXY, user.https_proxy, user.HTTP_PROXY, user.http_proxy].some(
    (value) => (value?.trim() ?? '') !== '',
  )
}

/**
 * `environment` with the user's own proxy variables in place of the ones the setting wrote, for a
 * process that reads the setting itself: the Session Host the desktop app starts.
 */
export function withUserProxyEnvironment<V extends string | undefined>(
  environment: Readonly<Record<string, V>>,
) {
  const result: Record<string, V | string> = { ...environment }
  const user = userProxyVariables(environment)
  for (const name of PROXY_VARIABLES) {
    const value = user[name]
    if (value === undefined) Reflect.deleteProperty(result, name)
    else result[name] = value
  }
  return result
}

const SCHEME_SEPARATOR = '://'

/** `value` percent-decoded, or as it is when it is not valid percent-encoding. */
function percentDecoded(value: string) {
  try {
    return decodeURIComponent(value)
  } catch {
    return value
  }
}

/**
 * The passwords in `environment`'s proxy addresses (`scheme://user:password@host`), as written and
 * percent-decoded, so a Run's shell output can hide them; none when no address carries one.
 */
export function proxyPasswords(environment: Environment) {
  const passwords = new Set<string>()
  for (const name of PROXY_VARIABLES) {
    const value = environment[name] ?? ''
    const at = value.lastIndexOf('@')
    const scheme = value.indexOf(SCHEME_SEPARATOR)
    const start = scheme === -1 ? 0 : scheme + SCHEME_SEPARATOR.length
    const userinfo = at === -1 ? '' : value.slice(start, at)
    const colon = userinfo.indexOf(':')
    if (colon === -1) continue
    const password = userinfo.slice(colon + 1)
    passwords.add(password).add(percentDecoded(password))
  }
  passwords.delete('')
  return [...passwords]
}
