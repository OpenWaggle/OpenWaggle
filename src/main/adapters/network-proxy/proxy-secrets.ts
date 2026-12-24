/*
 * What a Run's shell output may show of the proxy's credentials (ADR 0107), in the network proxy
 * module: a password exists only once a proxy is set, which loads it. The shell's redactor stays
 * in the main bundle (shell-proxy-password.ts) and asks for this list.
 */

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

/**
 * The user name and password of a proxy address, read from its authority alone: an empty password
 * for a user name alone (`http://TOKEN@proxy`); null for no credentials.
 */
function credentials(address: string) {
  const scheme = address.indexOf(SCHEME_SEPARATOR)
  const rest = address.slice(scheme === -1 ? 0 : scheme + SCHEME_SEPARATOR.length)
  const authority = rest.split(/[/?#]/u, 1)[0] ?? ''
  const userinfo = authority.slice(0, Math.max(authority.lastIndexOf('@'), 0))
  if (userinfo === '') return null
  const colon = userinfo.indexOf(':')
  if (colon === -1) return { user: userinfo, password: '' }
  return { user: userinfo.slice(0, colon), password: userinfo.slice(colon + 1) }
}

/**
 * The text that hides `password` in the output: the password itself from 4 characters, else its
 * whole `user:password@`, which ordinary words do not contain. Nothing for a user name alone: the
 * name is not a secret (ADR 0107), even a token used as one.
 */
function passwordText(user: string, password: string) {
  if (password === '') return []
  return [password.length >= MIN_PASSWORD_LENGTH ? password : `${user}:${password}@`]
}

const basicCredentials = (user: string, password: string) =>
  Buffer.from(`${user}:${password}`).toString('base64')

/**
 * What a command's output may show of the credentials in the proxy `addresses` of its environment
 * (shell-proxy-password.ts picks them): each password as written and percent-decoded, each form
 * by its own length (`passwordText`), and the `Basic` credentials `curl -v` prints in its
 * `Proxy-Authorization` header, for both forms. None when no address carries credentials.
 */
export function proxySecrets(addresses: readonly string[]) {
  const secrets = new Set<string>()
  for (const address of addresses) {
    const found = credentials(address)
    if (found === null) continue
    const user = percentDecoded(found.user)
    const password = percentDecoded(found.password)
    for (const text of [
      ...passwordText(found.user, found.password),
      ...passwordText(user, password),
    ]) {
      secrets.add(text)
    }
    secrets.add(basicCredentials(user, password)).add(basicCredentials(found.user, found.password))
  }
  return [...secrets]
}
