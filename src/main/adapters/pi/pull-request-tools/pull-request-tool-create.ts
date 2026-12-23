import type {
  OpenChangeRequestPayload,
  SourceControlRepositoryIdentity,
} from '@shared/types/change-request'
import {
  approvalRepository,
  authorizePullRequestWrite,
  type PullRequestWrite,
} from './pull-request-tool-authorize'
import { unsupportedWrite } from './pull-request-tool-capabilities'
import type { PullRequestToolEnv } from './pull-request-tool-context'
import { answered, failed } from './pull-request-tool-result'
import { summaryRow } from './pull-request-tool-sections'
import { namedRepository, sessionSourceControl } from './pull-request-tool-target'
import type { PullRequestCreateParameters } from './pull-request-tools-parameters'

/*
 * `pull_request_create`: opens a request for a branch already pushed (it never pushes), then links
 * it to the Session with the `agent-tool` source (`linkChangeRequest`). A target other than the
 * Session's remote repository on the same host is a fork's request: its head is the remote's.
 */

function sameRepository(
  left: SourceControlRepositoryIdentity,
  right: SourceControlRepositoryIdentity,
) {
  const key = (repository: SourceControlRepositoryIdentity) =>
    `${repository.host}/${repository.owner}/${repository.repository}`.toLowerCase()
  return key(left) === key(right)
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
      : { headOwner: origin.owner, headRepository: `${origin.owner}/${origin.repository}` }),
  }
  return payload
}

function createWrite(payload: OpenChangeRequestPayload, target: SourceControlRepositoryIdentity) {
  const name = `${target.owner}/${target.repository}`
  const into = payload.baseRef === undefined ? '' : ` into ${payload.baseRef}`
  const write: PullRequestWrite = {
    grant: 'create',
    resource: `${target.host}/${name}`,
    action: `open a ${payload.draft === true ? 'draft ' : ''}request in ${approvalRepository(target)} from ${payload.headRef}${into}, titled "${payload.title}"`,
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
    created: summaryRow(created.value, false),
    headCommit: created.value.headCommit,
    linkedToSession: linked === 'linked' || linked === 'unchanged',
  })
}
