import { sha256 } from '../../adapters/platform/hashing'

/*
 * The account a saved or environment token signs in as (ADR 0098), shared by Settings and the
 * change-request composition so a token costs one viewer request, not one per caller. Entries are
 * keyed by host and a hash of the token, never the token itself.
 */

/** The login a token signs in as on a host, or the host's reason for refusing it. */
export type ProviderTokenLogin = (
  host: string,
  token: string,
) => Promise<
  { readonly ok: true; readonly login: string } | { readonly ok: false; readonly message: string }
>

/** How long a host is given to name a token's account. */
const TOKEN_LOGIN_WAIT_MS = 5_000
/** How long a refused or unanswered token is not asked about again. */
export const TOKEN_LOGIN_RETRY_MS = 5 * 60_000
/** Tokens whose answer is remembered; the least recently used goes first. */
const TOKEN_LOGIN_LIMIT = 64

interface KnownLogin {
  /** Null when the host refused the token or did not answer in time. */
  readonly login: string | null
  /** When a null answer may be asked again; never for a login. */
  readonly retryAt: number
}

const known = new Map<string, KnownLogin>()
const asking = new Map<string, Promise<string | null>>()

function keyOf(host: string, token: string) {
  return `${host}\u0000${sha256(token, 'hex')}`
}

function remember(key: string, answer: KnownLogin) {
  known.delete(key)
  known.set(key, answer)
  while (known.size > TOKEN_LOGIN_LIMIT) {
    const oldest = known.keys().next()
    if (oldest.done) break
    known.delete(oldest.value)
  }
}

/** Remembers the account a host named for a token, for example when Settings checked it. */
export function rememberTokenLogin(host: string, token: string, login: string) {
  remember(keyOf(host, token), { login, retryAt: Number.POSITIVE_INFINITY })
}

/**
 * What is known of a token's account without asking: the login, null when the host refused or
 * did not answer a few minutes ago, or undefined when nobody asked yet (or that was long ago).
 */
export function knownTokenLogin(host: string, token: string, now: number = Date.now()) {
  const entry = known.get(keyOf(host, token))
  if (entry === undefined || (entry.login === null && entry.retryAt <= now)) return undefined
  return entry.login
}

async function ask(host: string, token: string, tokenLogin: ProviderTokenLogin) {
  let timer: ReturnType<typeof setTimeout> | undefined
  const timeout = new Promise<null>((resolve) => {
    timer = setTimeout(() => resolve(null), TOKEN_LOGIN_WAIT_MS)
  })
  try {
    const answer = await Promise.race([tokenLogin(host, token).catch(() => null), timeout])
    return answer?.ok === true ? answer.login : null
  } finally {
    clearTimeout(timer)
  }
}

/**
 * The account a token signs in as: what is known, else one request shared by every caller asking
 * at once. Null when the host refused it or did not answer in `TOKEN_LOGIN_WAIT_MS`, which is
 * remembered for `TOKEN_LOGIN_RETRY_MS`. Never rejects.
 */
export function tokenLoginFor(
  host: string,
  token: string,
  tokenLogin: ProviderTokenLogin,
  now: () => number = Date.now,
) {
  const current = knownTokenLogin(host, token, now())
  if (current !== undefined) return Promise.resolve(current)
  const key = keyOf(host, token)
  const running = asking.get(key)
  if (running !== undefined) return running
  const answer = ask(host, token, tokenLogin).then((login) => {
    asking.delete(key)
    remember(key, { login, retryAt: login === null ? now() + TOKEN_LOGIN_RETRY_MS : Infinity })
    return login
  })
  asking.set(key, answer)
  return answer
}

export function clearTokenLoginsForTests() {
  known.clear()
  asking.clear()
}
