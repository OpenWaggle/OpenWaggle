import type { Environment } from '../../host-proxy-environment'

/*
 * What a Run's shell output may show of the proxy's credentials (ADR 0107), in the network proxy
 * module: a password exists only once a proxy is set, which loads it. The shell's redactor stays
 * in the main bundle (shell-proxy-password.ts) and asks for this list.
 */

/** The variables whose proxy address may carry credentials, in any case (Windows has no case). */
const ADDRESS_VARIABLES = new Set(['https_proxy', 'http_proxy'])
const SCHEME_SEPARATOR = '://'
/** A shorter password would turn ordinary words of the output into the marker. */
const MIN_PASSWORD_LENGTH = 4

/** `value` percent-decoded, or as it is when it is not valid percent-encoding. */
function percentDecoded(value: string) {
  try {
    return decodeURIComponent(value)
  } catch {
    return value
  }
}

/** The user name and password of a proxy address, read from its authority alone; null for none. */
function credentials(address: string) {
  const scheme = address.indexOf(SCHEME_SEPARATOR)
  const rest = address.slice(scheme === -1 ? 0 : scheme + SCHEME_SEPARATOR.length)
  const authority = rest.split(/[/?#]/u, 1)[0] ?? ''
  const userinfo = authority.slice(0, Math.max(authority.lastIndexOf('@'), 0))
  const colon = userinfo.indexOf(':')
  if (colon === -1 || colon === userinfo.length - 1) return null
  return { user: userinfo.slice(0, colon), password: userinfo.slice(colon + 1) }
}

const basicCredentials = (user: string, password: string) =>
  Buffer.from(`${user}:${password}`).toString('base64')

/**
 * What a command's output may show of the credentials in `environment`'s proxy addresses: each
 * password as written and percent-decoded (4 characters or more), and the `Basic` credentials
 * `curl -v` prints in its `Proxy-Authorization` header, for both forms. None when no address
 * carries a password.
 */
export function proxySecrets(environment: Environment) {
  const secrets = new Set<string>()
  for (const [name, value] of Object.entries(environment)) {
    if (!ADDRESS_VARIABLES.has(name.toLowerCase()) || value === undefined) continue
    const found = credentials(value)
    if (found === null) continue
    const user = percentDecoded(found.user)
    const password = percentDecoded(found.password)
    if (password.length >= MIN_PASSWORD_LENGTH) secrets.add(found.password).add(password)
    secrets.add(basicCredentials(user, password)).add(basicCredentials(found.user, found.password))
  }
  return [...secrets]
}
