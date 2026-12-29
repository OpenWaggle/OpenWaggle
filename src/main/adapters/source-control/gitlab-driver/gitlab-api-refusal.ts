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

/** How long the driver keeps who glab said it is signed in as on a host, as the resolver keeps a CLI token. */
export const VIEWER_MEMORY_MS = 5 * 60_000

type ViewerRun = (
  args: readonly string[],
  options: { readonly input: string },
) => Promise<ViewerAnswer>

/**
 * Names the account glab is signed in as in a call that ended in an access failure
 * (`accessFailure`), and how to use another, as a GitHub refusal names its credential (ADR 0098).
 * Any other outcome passes as it is. The account is asked once per host for `VIEWER_MEMORY_MS`,
 * counted from the question, so a watch whose reads keep failing, or a page of failures at once,
 * runs one more `glab` at most.
 */
export function createAccountNamer(glab: ViewerRun, now: () => number = Date.now) {
  // The question, not its answer, is kept: failures that arrive before glab answers share it.
  const known = new Map<string, { readonly login: Promise<string | null>; readonly at: number }>()
  function loginFor(host: string) {
    const key = host.toLowerCase()
    const held = known.get(key)
    if (held !== undefined && now() - held.at < VIEWER_MEMORY_MS) return held.login
    const login = glab(graphqlArgs(host), { input: VIEWER_DOCUMENT }).then(loginOf, () => null)
    known.set(key, { login, at: now() })
    return login
  }
  return async <T>(outcome: ChangeRequestOutcome<T>, host: string) => {
    if (outcome.ok || !isAccessFailure(outcome)) return outcome
    const hint = providerCredentialAccessHint({
      provider: 'gitlab',
      host,
      source: 'cli',
      account: await loginFor(host),
      environmentVariable: null,
    })
    const named: ChangeRequestOutcome<T> = { ...outcome, message: `${outcome.message} ${hint}` }
    return named
  }
}
