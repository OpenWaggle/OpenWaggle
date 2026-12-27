import type {
  OpenChangeRequestPayload,
  SourceControlRepositoryIdentity,
} from '@shared/types/change-request'
import {
  approvalRepository,
  requestNoun,
  authorizePullRequestWrite,
  type PullRequestWrite,
} from './pull-request-tool-authorize'
import { unsupportedWrite } from './pull-request-tool-capabilities'
import type { PullRequestToolEnv } from './pull-request-tool-context'
import { answered, failed } from './pull-request-tool-result'
import { summaryRow } from './pull-request-tool-sections'
import { labelOf, namedRepository, sessionSourceControl } from './pull-request-tool-target'
import type { PullRequestCreateParameters } from './pull-request-tools-parameters'

/*
 * `pull_request_create`: opens a request for a branch already pushed (it never pushes), then links
 * it to the Session with the `agent-tool` source (`linkChangeRequest`). A target other than the
 * Session's remote repository on the same host is a fork's request: its head is the remote's.
 */

/** `owner/name`. */
function nameOf(repository: SourceControlRepositoryIdentity) {
  return `${repository.owner}/${repository.repository}`
}

function sameRepository(
  left: SourceControlRepositoryIdentity,
  right: SourceControlRepositoryIdentity,
) {
  const key = (repository: SourceControlRepositoryIdentity) =>
    `${repository.host}/${repository.owner}/${repository.repository}`.toLowerCase()
  return key(left) === key(right)
}

/**
 * Why the provider's driver cannot name the remote's branch as the head of a request into
 * `target`, or null. GitHub names a head outside the target by its owner alone (`owner:branch`,
 * github-driver-create.ts), so a request between two repositories of one owner would look for the
 * branch in the target.
 */
function unreachableHead(
  target: SourceControlRepositoryIdentity,
  origin: SourceControlRepositoryIdentity,
) {
  if (sameRepository(target, origin) || target.provider !== 'github') return null
  if (target.owner.toLowerCase() !== origin.owner.toLowerCase()) return null
  return failed(
    'unsupported',
    `${nameOf(origin)} and ${nameOf(target)} have one owner, and OpenWaggle cannot open a request across two repositories of one owner from here. Nothing was created; the user can open it on ${target.host}.`,
  )
}

/** The create the call asks for, from the Session's remote or, for another repository, its fork. */
function payloadFor(
  params: PullRequestCreateParameters,
  head: string,
  target: SourceControlRepositoryIdentity,
  origin: SourceControlRepositoryIdentity,
) {
  const payload: OpenChangeRequestPayload = {
    headRef: head,
    title: params.title,
    ...(params.body === undefined ? {} : { body: params.body }),
    ...(params.base === undefined ? {} : { baseRef: params.base }),
    ...(params.draft === true ? { draft: true } : {}),
    targetRepository: target,
    ...(sameRepository(target, origin)
      ? {}
      : { headOwner: origin.owner, headRepository: nameOf(origin) }),
  }
  return payload
}

function createWrite(payload: OpenChangeRequestPayload, target: SourceControlRepositoryIdentity) {
  const into = payload.baseRef === undefined ? '' : ` into ${payload.baseRef}`
  // The head of a request from another repository is named with that repository.
  const from =
    payload.headRepository === undefined
      ? payload.headRef
      : `${payload.headRepository}:${payload.headRef}`
  const write: PullRequestWrite = {
    grant: 'create',
    provider: target.provider,
    resource: `${target.host}/${nameOf(target)}`,
    action: `open a ${payload.draft === true ? 'draft ' : ''}${requestNoun(target.provider)} in ${approvalRepository(target)} from ${from}${into}, titled "${payload.title}"`,
    ...(payload.body === undefined ? {} : { content: payload.body }),
  }
  return write
}

/** The repository and branch the request goes from and to. */
async function createTarget(env: PullRequestToolEnv, params: PullRequestCreateParameters) {
  const session = await sessionSourceControl(env)
  if (!session.ok) return session
  const origin = session.value.repository
  const repository =
    params.repository === undefined
      ? { ok: true as const, value: origin }
      : namedRepository(origin, params.repository)
  if (!repository.ok) return repository
  const unreachable = unreachableHead(repository.value, origin)
  if (unreachable) return unreachable
  const head = params.head ?? (await env.call.backend.currentBranch(env.workingPath))
  if (!head) {
    return failed(
      'invalid-target',
      "This Session's working tree is not on a branch: name the pushed branch with head.",
    )
  }
  const target = repository.value
  return { ok: true as const, value: { target, payload: payloadFor(params, head, target, origin) } }
}

export async function createPullRequest(
  env: PullRequestToolEnv,
  params: PullRequestCreateParameters,
) {
  const planned = await createTarget(env, params)
  if (!planned.ok) return planned
  const { target, payload } = planned.value
  const draft = payload.draft === true
  const missing = await unsupportedWrite(
    env,
    target,
    (capabilities) => (draft ? capabilities.draftRequests : capabilities.create),
    draft ? 'create draft change requests' : 'create change requests',
  )
  if (missing) return missing
  const refused = await authorizePullRequestWrite(env.call, createWrite(payload, target))
  if (refused) return refused
  const created = await env.service((service) =>
    service.create({ repository: target, workingPath: env.workingPath }, payload),
  )
  if (!created.ok) return created
  const linked = await env.call.backend.linkCreated({
    sessionId: env.call.sessionId,
    url: created.value.url,
    title: created.value.title,
  })
  return answered({
    request: labelOf(target, created.value.number),
    provider: target.provider,
    created: summaryRow(created.value, false),
    headCommit: created.value.headCommit,
    linkedToSession: linked === 'linked' || linked === 'unchanged',
    // The head's open request found after a refusal (this create opened nothing) or after a lost
    // answer (it may be this create's own).
    ...(created.foundAfter === 'refusal' ? { alreadyOpen: true } : {}),
    ...(created.foundAfter === 'lost-answer' ? { maybeOpenedByThisCall: true } : {}),
    ...(created.notice === undefined ? {} : { notice: created.notice }),
  })
}
