import { safeDecodeUnknown, Schema } from '@shared/schema'
import type { ChangeRequestOutcome } from '@shared/types/change-request-driver'
import { providerCredentialAccessHint } from '../../../services/source-control/provider-credential-hint'
import { parseIncluded, parseJson } from './gitlab-api-answer'
import { graphqlArgs } from './gitlab-api-args'
import { gitlabFailure, glabSignedOut, isAccessFailure } from './gitlab-api-failure'

/*
 * GitLab answers 401 Unauthorized both when glab has no usable sign-in and when the signed-in
 * account may not do a write: approving its own merge request or approving twice
 * (lib/api/merge_request_approvals.rb), merging without the role, cancelling an auto-merge it may
 * not cancel (`unauthorized!` in lib/api/merge_requests.rb). A signed-out glab does not refuse to
 * call: it calls anonymously. So a write's 401 asks once who is signed in. A named user means the
 * account may not do it, which no sign-in fixes; no user means the sign-in is the problem.
 */

/** The GraphQL document that asks who glab is signed in as. */
export const VIEWER_DOCUMENT = JSON.stringify({
  query: 'query Viewer { currentUser { username } }',
  variables: {},
})

/** What glab printed for the viewer query. */
export interface ViewerAnswer {
  readonly stdout: string
  readonly missing: boolean
}

const HTTP_ERROR_FLOOR = 400

const ViewerReply = Schema.Struct({
  data: Schema.Struct({ currentUser: Schema.NullOr(Schema.Struct({ username: Schema.String })) }),
})

function loginOf(answer: ViewerAnswer) {
  const http = answer.missing ? null : parseIncluded(answer.stdout)
  if (http === null || http.status >= HTTP_ERROR_FLOOR) return null
  const parsed = parseJson(http.body)
  const reply = parsed.ok ? safeDecodeUnknown(ViewerReply, parsed.value) : null
  const login = reply?.success === true ? (reply.data.data.currentUser?.username ?? '') : ''
  return login === '' ? null : login
}

/** A write GitLab answered 401: refused for a signed-in account, or a missing sign-in. */
export async function writeUnauthorized(
  host: string,
  said: string,
  askViewer: () => Promise<ViewerAnswer>,
) {
  const login = loginOf(await askViewer())
  if (login === null) return glabSignedOut(host)
  return gitlabFailure(
    'forbidden',
    `${said} GitLab refused this for @${login}, who is signed in to ${host}: the account may not do it.`,
  )
}

/**
 * A call that ended in an access failure (`accessFailure`) names the account glab is signed in as
 * and how to use another, as a GitHub refusal names its credential (ADR 0098). It asks glab once,
 * after the call; any other outcome passes as it is.
 */
export async function namedAccount<T>(
  outcome: ChangeRequestOutcome<T>,
  host: string,
  glab: (args: readonly string[], options: { readonly input: string }) => Promise<ViewerAnswer>,
) {
  if (outcome.ok || !isAccessFailure(outcome)) return outcome
  const login = await glab(graphqlArgs(host), { input: VIEWER_DOCUMENT }).then(loginOf, () => null)
  const hint = providerCredentialAccessHint({
    provider: 'gitlab',
    host,
    source: 'cli',
    account: login,
    environmentVariable: null,
  })
  const named: ChangeRequestOutcome<T> = { ...outcome, message: `${outcome.message} ${hint}` }
  return named
}
