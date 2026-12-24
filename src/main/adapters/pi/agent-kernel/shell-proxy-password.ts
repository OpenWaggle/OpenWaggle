import type { BashOperations } from '@earendil-works/pi-coding-agent'
import type { Environment } from '../../../host-proxy-environment'
import { createOutputRedactor } from './shell-provider-credential'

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

/**
 * A Run's shell operations that keep the proxy variables in each command's environment, so git,
 * package managers and curl reach the proxy with its credentials, and show `[redacted]` wherever
 * the output prints them ({@link proxySecrets}, ADR 0107, with ADR 0098's redactor). A proxy from
 * Pi's `httpProxy` setting and one from the shell's variables are both in that environment. A
 * command whose proxy has no password runs as it is, with no redactor.
 */
export function withShellProxyPasswordRedaction(operations: BashOperations) {
  const wrapped: BashOperations = {
    exec: async (command, cwd, options) => {
      const secrets = options.env === undefined ? [] : proxySecrets(options.env)
      if (secrets.length === 0) return operations.exec(command, cwd, options)
      const redactor = createOutputRedactor(secrets, options.onData)
      try {
        return await operations.exec(command, cwd, { ...options, onData: redactor.write })
      } finally {
        redactor.end()
      }
    },
  }
  return wrapped
}
