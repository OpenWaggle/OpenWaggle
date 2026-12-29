import { SOURCE_CONTROL_PROVIDER_NAMES } from '@shared/types/change-request'
import type { IssueOutcome, IssueRepositoryTarget, IssueTarget } from '@shared/types/issue-tracker'
import type { SourceControlProviderSource } from '@shared/types/source-control'
import { isKnownIssueHost, parseIssueUrl } from '@shared/utils/issue-url'
import type { IssueTrackerService } from '../../../services/source-control/issue-tracker-service'
import type { PullRequestToolEnv } from '../pull-request-tools/pull-request-tool-context'
import { answered, failed } from '../pull-request-tools/pull-request-tool-result'
import { resolveRepository } from '../pull-request-tools/pull-request-tool-target'
import { authorizeIssueWrite, type IssueToolCall } from './issue-tool-authorize'
import type {
  IssueCommentParameters,
  IssueCreateParameters,
  IssueLinkParameters,
  IssueListParameters,
  IssueReadParameters,
  IssueUnlinkParameters,
} from './issue-tools-parameters'

const DEFAULT_LIST_LIMIT = 30
const GUESSED_SOURCES: ReadonlySet<SourceControlProviderSource> = new Set([
  'host-name',
  'repository-path',
])

export interface IssueToolEnv {
  readonly call: IssueToolCall
  readonly workingPath: string
  readonly projectRoot: string
  readonly service: <T>(
    run: (service: IssueTrackerService) => Promise<IssueOutcome<T>>,
  ) => Promise<IssueOutcome<T>>
}

function asPullRequestEnv(env: IssueToolEnv) {
  const { signal, resolveAuthorizationMode, scratchDirectory } = env.call
  const prEnv: PullRequestToolEnv = {
    call: {
      name: 'pull_request_read',
      toolCallId: env.call.toolCallId,
      params: env.call.params,
      ctx: env.call.ctx,
      ...(signal !== undefined ? { signal } : {}),
      sessionId: env.call.sessionId,
      workspace: env.call.workspace,
      backend: env.call.backend,
      ...(resolveAuthorizationMode !== undefined ? { resolveAuthorizationMode } : {}),
      ...(scratchDirectory !== undefined ? { scratchDirectory } : {}),
    },
    workingPath: env.workingPath,
    projectRoot: env.projectRoot,
    service: (run) => env.call.backend.service().use(run),
  }
  return prEnv
}

async function resolveIssueRepo(env: IssueToolEnv, repository: string | undefined) {
  const repo = await resolveRepository(asPullRequestEnv(env), repository)
  if (!repo.ok) return repo
  const target: IssueRepositoryTarget = {
    tracker: repo.value.provider,
    host: repo.value.host,
    owner: repo.value.owner,
    repository: repo.value.repository,
    workingPath: env.workingPath,
  }
  return { ok: true as const, target }
}

async function resolveIssueFromUrl(env: IssueToolEnv, url: string) {
  const parsed = parseIssueUrl(url, isKnownIssueHost)
  if (!parsed?.host || !parsed.owner || !parsed.repository || parsed.number === null) {
    return failed('invalid-target', `"${url}" is not the web address of an issue.`)
  }
  // Always verify the host against settings/built-ins; never trust path shapes on untrusted hosts.
  const resolved = await env.call.backend.resolveRemoteRepository(
    env.workingPath,
    `https://${parsed.host}/${parsed.owner}/${parsed.repository}.git`,
  )
  if (!resolved || resolved.source === null || GUESSED_SOURCES.has(resolved.source)) {
    return failed(
      'invalid-target',
      `OpenWaggle does not know which provider runs ${parsed.host}. Ask the user to choose GitHub, GitLab or TanStack Source for it in Settings > Connections > Source control, or to let you set it with source_control.`,
    )
  }
  const { repository } = resolved
  if (parsed.tracker !== null && repository.provider !== parsed.tracker) {
    const known: Readonly<Record<string, string>> = SOURCE_CONTROL_PROVIDER_NAMES
    const actualName = known[repository.provider] ?? repository.provider
    const urlName = known[parsed.tracker] ?? parsed.tracker
    return failed(
      'invalid-target',
      `${parsed.host} runs ${actualName} in the user's settings, but "${url}" is a ${urlName} address.`,
    )
  }
  const target: IssueTarget = {
    tracker: repository.provider,
    host: parsed.host,
    owner: parsed.owner,
    repository: parsed.repository,
    number: parsed.number,
    workingPath: env.workingPath,
  }
  return {
    ok: true as const,
    target,
    label: `${parsed.owner}/${parsed.repository}#${parsed.number}`,
  }
}

export async function resolveIssueTarget(
  env: IssueToolEnv,
  params: { readonly url?: string; readonly number?: number; readonly repository?: string },
) {
  if (params.url !== undefined) {
    if (params.number !== undefined || params.repository !== undefined) {
      return failed(
        'invalid-target',
        'Name the issue by url, or by number and repository, not both.',
      )
    }
    return resolveIssueFromUrl(env, params.url)
  }
  if (params.number === undefined) {
    return failed('invalid-target', 'Provide either url or number to identify the issue.')
  }
  const repo = await resolveIssueRepo(env, params.repository)
  if (!repo.ok) return repo
  const target: IssueTarget = { ...repo.target, number: params.number }
  return {
    ok: true as const,
    target,
    label: `${repo.target.owner}/${repo.target.repository}#${params.number}`,
  }
}

export async function handleIssueList(env: IssueToolEnv, params: IssueListParameters) {
  const repo = await resolveIssueRepo(env, params.repository)
  if (!repo.ok) return repo
  const filters = {
    ...(params.labels ? { labels: params.labels } : {}),
    ...(params.author ? { author: params.author } : {}),
    ...(params.assignee ? { assignee: params.assignee } : {}),
    ...(params.search ? { search: params.search } : {}),
  }
  const state = params.state ?? 'open'
  const limit = params.limit ?? DEFAULT_LIST_LIMIT
  const outcome =
    params.involving !== undefined
      ? await env.service((s) =>
          s.listInvolvingViewer({
            target: { tracker: repo.target.tracker, host: repo.target.host },
            involvement: params.involving ?? 'involved',
            state,
            limit,
            ...(params.cursor ? { cursor: params.cursor } : {}),
            ...(Object.keys(filters).length > 0 ? { filters } : {}),
          }),
        )
      : await env.service((s) =>
          s.list({
            target: repo.target,
            state,
            limit,
            ...(params.cursor ? { cursor: params.cursor } : {}),
            ...(Object.keys(filters).length > 0 ? { filters } : {}),
          }),
        )
  if (!outcome.ok) return outcome
  return answered({
    tracker: repo.target.tracker,
    host: repo.target.host,
    issues: outcome.value.items,
    nextCursor: outcome.value.nextCursor,
  })
}

export async function handleIssueRead(env: IssueToolEnv, params: IssueReadParameters) {
  const resolved = await resolveIssueTarget(env, params)
  if (!resolved.ok) return resolved
  const detail = await env.service((s) => s.detail(resolved.target))
  if (!detail.ok) return detail
  const includeComments = params.includeComments ?? true
  const comments = includeComments
    ? await env.service((s) => s.comments(resolved.target, params.cursor ?? null))
    : null
  return answered({
    tracker: resolved.target.tracker,
    issue: detail.value,
    ...(comments?.ok ? { comments: comments.value } : {}),
  })
}

function createApprovalPreview(params: IssueCreateParameters) {
  const lines = [`Title: ${params.title}`]
  if (params.labels && params.labels.length > 0) {
    lines.push(`Labels: ${params.labels.join(', ')}`)
  }
  if (params.assignees && params.assignees.length > 0) {
    lines.push(`Assignees: ${params.assignees.join(', ')}`)
  }
  if (params.body) {
    lines.push('', params.body)
  }
  return lines.join('\n')
}

export async function handleIssueCreate(env: IssueToolEnv, params: IssueCreateParameters) {
  const repo = await resolveIssueRepo(env, params.repository)
  if (!repo.ok) return repo
  const resource = `${repo.target.host}/${repo.target.owner}/${repo.target.repository}`
  const denied = await authorizeIssueWrite(env.call, {
    grant: 'create',
    tracker: repo.target.tracker,
    resource,
    action: `create an issue in ${repo.target.owner}/${repo.target.repository}`,
    content: createApprovalPreview(params),
  })
  if (denied !== null) return denied
  const created = await env.service((s) =>
    s.create(repo.target, {
      title: params.title,
      ...(params.body === undefined ? {} : { body: params.body }),
      ...(params.labels === undefined ? {} : { labels: params.labels }),
      ...(params.assignees === undefined ? {} : { assignees: params.assignees }),
    }),
  )
  if (!created.ok) return created
  const linkResult = await env.call.backend
    .linkIssue(env.call.sessionId, { url: created.value.url })
    .catch(() => null)
  return answered({
    tracker: repo.target.tracker,
    issue: created.value,
    linked: linkResult?.status === 'linked' || linkResult?.status === 'unchanged',
    ...(created.notice === undefined ? {} : { notice: created.notice }),
  })
}

export async function handleIssueComment(env: IssueToolEnv, params: IssueCommentParameters) {
  const resolved = await resolveIssueTarget(env, params)
  if (!resolved.ok) return resolved
  const resource = `${resolved.target.host}/${resolved.label}`
  const denied = await authorizeIssueWrite(env.call, {
    grant: 'comment',
    tracker: resolved.target.tracker,
    resource,
    action: `comment on issue ${resolved.label}`,
    content: params.body,
  })
  if (denied !== null) return denied
  const result = await env.service((s) => s.comment(resolved.target, params.body))
  if (!result.ok) return result
  return answered({
    tracker: resolved.target.tracker,
    issue: resolved.label,
    commented: true,
    ...(result.notice === undefined ? {} : { notice: result.notice }),
  })
}

export async function handleIssueLink(env: IssueToolEnv, params: IssueLinkParameters) {
  const result = await env.call.backend.linkIssue(env.call.sessionId, { url: params.url })
  if (result === null) {
    return failed('unknown', 'Issue linking is unavailable in this process.')
  }
  if (result.status === 'refused') return failed('invalid-target', result.message)
  return answered({ status: result.status, url: params.url })
}

export async function handleIssueUnlink(env: IssueToolEnv, params: IssueUnlinkParameters) {
  const result = await env.call.backend.unlinkIssue(env.call.sessionId, { url: params.url })
  if (result === null) {
    return failed('unknown', 'Issue unlinking is unavailable in this process.')
  }
  return answered({ status: result.status, url: params.url })
}
