import { createSourceApiClient } from './source-api-client'
import type { TanstackSourceDriverOptions } from './source-driver-context'
import { UserSchema } from './source-driver-schemas'
import { createTanstackSourceChangeRequestDriver } from './tanstack-source-change-request-driver'
import { createTanstackSourceIssueDriver } from './tanstack-source-issue-driver'
import { decodeUnknownResult } from '@shared/schema'
import * as Result from 'effect/Result'
import { parseJsonBody } from '../github-api/github-api-response'

/*
 * The TanStack Source driver's entry: the factory the Host's lazy module calls with its `fetch`,
 * its credential resolver and the hook that drops a refused token. It reads no file and no
 * environment variable, and starts no process.
 */

export type TanstackSourceTokenLogin =
  | { readonly ok: true; readonly login: string }
  | { readonly ok: false; readonly message: string }

export function createTanstackSourceChangeRequests(options: TanstackSourceDriverOptions) {
  const client = createSourceApiClient(options)
  const driver = createTanstackSourceChangeRequestDriver(options, client)
  const issueDriver = createTanstackSourceIssueDriver(options, client)
  /** The Settings check of a token: one `GET /user` with it. */
  const tokenLogin = async (host: string, token: string) => {
    const sent = await client.send({ host, token }, { path: '/user' })
    if (!sent.ok) {
      const message =
        sent.failure.kind === 'unauthenticated'
          ? 'This token is unknown, revoked or expired.'
          : sent.failure.message
      return { ok: false, message } satisfies TanstackSourceTokenLogin
    }
    const parsed = parseJsonBody(sent.answer.body)
    const decoded = parsed.ok ? decodeUnknownResult(UserSchema, parsed.value) : null
    if (decoded === null || !Result.isSuccess(decoded)) {
      const message = `TanStack Source at ${host} sent an answer OpenWaggle could not read.`
      return { ok: false, message } satisfies TanstackSourceTokenLogin
    }
    return { ok: true, login: decoded.success.username } satisfies TanstackSourceTokenLogin
  }
  return { driver, issueDriver, tokenLogin }
}
