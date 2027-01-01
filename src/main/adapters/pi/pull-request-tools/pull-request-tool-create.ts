import type {
  ChangeRequestTemplate,
  OpenChangeRequestPayload,
  SourceControlRepositoryIdentity,
} from '@shared/types/change-request'
import {
  defaultChangeRequestTemplate,
  discoverChangeRequestTemplatesAndConventions,
  resolveChangeRequestTemplate,
} from '../../../services/source-control/change-request-templates'
import {
  approvalRepository,
  authorizePullRequestWrite,
  type PullRequestWrite,
  requestNoun,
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
 * With `inspectTemplates: true`, runs read-only and returns local PR/MR templates and writing
 * conventions (bodies only for the `template` named) without asking for write authorization or
 * calling the host.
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
  title: string,
  body: string | undefined,
  head: string,
  target: SourceControlRepositoryIdentity,
  origin: SourceControlRepositoryIdentity,
) {
  const payload: OpenChangeRequestPayload = {
    headRef: head,
    title,
    ...(body === undefined ? {} : { body }),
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

/** The failure for a `template` that names none of the repository's templates. */
function unknownTemplate(selector: string, templates: readonly ChangeRequestTemplate[]) {
  const available =
    templates.length === 0
      ? 'No PR/MR templates were found in this repository.'
      : `Available templates: ${templates.map((item) => `${item.name} (${item.path})`).join(', ')}.`
  return failed('invalid-target', `Unknown template "${selector}". ${available}`)
}

/** The most of a template's text an inspection returns, so one template stays under the limit. */
const MAX_INSPECTED_BODY_CHARS = 12_000

/** The named template with its body, clipped and marked when it is long. */
function templateWithBody(template: ChangeRequestTemplate) {
  const clipped = template.body.length > MAX_INSPECTED_BODY_CHARS
  return {
    ...templateSummary(template),
    body: clipped ? template.body.slice(0, MAX_INSPECTED_BODY_CHARS) : template.body,
    ...(clipped
      ? { bodyClipped: 'Leave body out of the create call to use the whole template.' }
      : {}),
  }
}

/** A template without its body: name, path and whether it is the default. */
function templateSummary(template: ChangeRequestTemplate) {
  return {
    name: template.name,
    path: template.path,
    ...(template.isDefault ? { isDefault: true } : {}),
  }
}

function resolveBodyAndTemplate(
  params: PullRequestCreateParameters,
  templates: readonly ChangeRequestTemplate[],
) {
  if (params.template !== undefined) {
    const matched = resolveChangeRequestTemplate(templates, params.template)
    if (matched === null) return unknownTemplate(params.template, templates)
    // An explicit body wins, so the template is not what the request was written from.
    return params.body === undefined
      ? { ok: true as const, value: { body: matched.body, templateUsed: matched.path } }
      : { ok: true as const, value: { body: params.body, templateUsed: undefined } }
  }
  if (params.body !== undefined) {
    return { ok: true as const, value: { body: params.body, templateUsed: undefined } }
  }
  const selected = defaultChangeRequestTemplate(templates)
  if (selected !== null) {
    return { ok: true as const, value: { body: selected.body, templateUsed: selected.path } }
  }
  return { ok: true as const, value: { body: undefined, templateUsed: undefined } }
}

/**
 * Read-only inspection of repository PR/MR templates and writing conventions. The conventions come
 * first and the templates are listed without their bodies, so a large template cannot push them
 * past the result limit; only the template named in `template` carries its body.
 */
async function inspectRepositoryTemplates(
  env: PullRequestToolEnv,
  params: PullRequestCreateParameters,
) {
  const session = await sessionSourceControl(env)
  const provider = session.ok ? session.value.repository.provider : null
  const discovered = await discoverChangeRequestTemplatesAndConventions(env.workingPath, provider)
  const named =
    params.template === undefined
      ? undefined
      : resolveChangeRequestTemplate(discovered.templates, params.template)
  if (params.template !== undefined && named === null) {
    return unknownTemplate(params.template, discovered.templates)
  }
  return answered({
    ...(provider === null ? {} : { provider }),
    ...(discovered.writingConventions === undefined
      ? {}
      : { writingConventions: discovered.writingConventions }),
    templates: discovered.templates.map((template) =>
      template === named ? templateWithBody(template) : templateSummary(template),
    ),
  })
}

/** The repository, branch, templates, and payload the request goes from and to. */
async function createTarget(
  env: PullRequestToolEnv,
  params: PullRequestCreateParameters,
  title: string,
) {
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
  const discovered = await discoverChangeRequestTemplatesAndConventions(
    env.workingPath,
    target.provider,
  )
  const resolved = resolveBodyAndTemplate(params, discovered.templates)
  if (!resolved.ok) return resolved
  return {
    ok: true as const,
    value: {
      target,
      discovered,
      templateUsed: resolved.value.templateUsed,
      payload: payloadFor(params, title, resolved.value.body, head, target, origin),
    },
  }
}

function buildCreateAnswer(input: {
  readonly target: SourceControlRepositoryIdentity
  readonly created: {
    readonly value: Parameters<typeof summaryRow>[0] & {
      readonly number: number
      readonly headCommit: string | null
    }
    readonly foundAfter?: 'refusal' | 'lost-answer'
    readonly notice?: string
  }
  readonly linked: string | null
  readonly templateUsed: string | undefined
  readonly discovered: Awaited<ReturnType<typeof discoverChangeRequestTemplatesAndConventions>>
}) {
  const { target, created, linked, templateUsed, discovered } = input
  const availableTemplates = discovered.templates.map(templateSummary)
  return answered({
    request: labelOf(target, created.value.number),
    provider: target.provider,
    created: summaryRow(created.value, false),
    headCommit: created.value.headCommit,
    linkedToSession: linked === 'linked' || linked === 'unchanged',
    ...(templateUsed === undefined ? {} : { templateUsed }),
    ...(availableTemplates.length > 0 ? { availableTemplates } : {}),
    ...(discovered.writingConventions === undefined
      ? {}
      : { writingConventions: discovered.writingConventions }),
    // The head's open request found after a refusal (this create opened nothing) or after a lost
    // answer (it may be this create's own).
    ...(created.foundAfter === 'refusal' ? { alreadyOpen: true } : {}),
    ...(created.foundAfter === 'lost-answer' ? { maybeOpenedByThisCall: true } : {}),
    ...(created.notice === undefined ? {} : { notice: created.notice }),
  })
}

export async function createPullRequest(
  env: PullRequestToolEnv,
  params: PullRequestCreateParameters,
) {
  if (params.inspectTemplates === true) {
    return inspectRepositoryTemplates(env, params)
  }
  if (params.title === undefined || params.title.trim().length === 0) {
    return failed(
      'invalid-target',
      'title is required when creating a pull or merge request (pass inspectTemplates: true to inspect local templates without creating).',
    )
  }
  const planned = await createTarget(env, params, params.title)
  if (!planned.ok) return planned
  const { target, payload, discovered, templateUsed } = planned.value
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
  return buildCreateAnswer({ target, created, linked, templateUsed, discovered })
}
