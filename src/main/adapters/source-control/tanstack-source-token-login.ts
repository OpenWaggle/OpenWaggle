import * as Schema from 'effect/Schema'
import { safeDecodeUnknown } from '@shared/schema'

/*
 * The account a TanStack Source token signs in as: `GET /api/v1/user`, which answers
 * `{ id, username, email }` (the src skill's REST reference). One request, sent only to the host
 * asked about; a redirect is refused so the token never follows one to another host.
 */

const USER_PATH = '/api/v1/user'
const TOKEN_CHECK_TIMEOUT_MS = 10_000
const UNAUTHORIZED = 401

const UserReply = Schema.Struct({ username: Schema.String })

/** The `fetch` the check sends its one request with. */
export type TokenCheckFetch = (url: string, init: RequestInit) => Promise<Response>

/** The login a token signs in as on a TanStack Source host, or its refusal; rejects offline. */
export function createTanstackSourceTokenLogin(fetch: TokenCheckFetch) {
  return async (host: string, token: string) => {
    const response = await fetch(`https://${host}${USER_PATH}`, {
      headers: { authorization: `Bearer ${token}`, accept: 'application/json' },
      redirect: 'error',
      signal: AbortSignal.timeout(TOKEN_CHECK_TIMEOUT_MS),
    })
    if (response.status === UNAUTHORIZED) {
      return { ok: false as const, message: 'This token is unknown, revoked or expired.' }
    }
    const user = response.ok ? safeDecodeUnknown(UserReply, await response.json()) : null
    if (user?.success !== true) {
      return {
        ok: false as const,
        message: `${host} did not say whose token this is (${response.status}).`,
      }
    }
    return { ok: true as const, login: user.data.username }
  }
}
