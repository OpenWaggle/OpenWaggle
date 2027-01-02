import { safeDecodeUnknown } from '@shared/schema'
import { changeRequestReadOptionsSchema } from '@shared/schemas/change-request-page'
import {
  issueContactLinkSchema,
  issueRepositoryReadTargetSchema,
  issueSectionRequestSchema,
} from '@shared/schemas/issue-page'
import type { SessionId } from '@shared/types/brand'
import type {
  IssuePageDetail,
  IssueProjectRepository,
  IssueSectionRead,
  IssueSectionRequest,
} from '@shared/types/issue-page'
import type {
  IssueFailure,
  IssueOutcome,
  IssueRepositoryTarget,
  IssueTarget,
  IssueTemplatesResult,
} from '@shared/types/issue-tracker'
import type { LinkedIssueTarget } from '@shared/types/linked-issue'
import { parseIssueUrl } from '@shared/utils/issue-url'
import {
  issueProjectRepositories,
  listIssuesFromWindow,
  projectPathForIssue,
  splitIssueRepository,
} from './issue-page-list-api'
import type { IssueTrackerService } from './issue-tracker-service'

export { issueProjectRepositories, listIssuesFromWindow }

export type IssueWindowAnswer<T> =
  | { readonly ok: true; readonly value: T }
  | { readonly ok: false; readonly invalid: string }

export interface IssuePageHost {
  readonly tracker: string
  readonly host: string
}

export interface IssuePageBackend {
  readonly service: <T>(
    run: (service: IssueTrackerService) => Promise<IssueOutcome<T>>,
  ) => Promise<IssueOutcome<T>>
  readonly hosts: () => Promise<readonly IssuePageHost[]>
  readonly projects: () => Promise<readonly IssueProjectRepository[]>
  readonly trackerForHost: (host: string) => Promise<string | null>
  readonly linkCreatedIssue: (sessionId: SessionId, url: string) => Promise<void>
}

export async function resolveIssueTarget(target: LinkedIssueTarget, backend: IssuePageBackend) {
  // The host's tracker comes from Settings (or a built-in host), never from the path shape alone.
  // It also decides the shapes several forges share: `/group/subgroup/project/issues/7` is GitLab's
  // older address only on a GitLab host, and a GitHub Enterprise host names its tracker the same
  // way, as change requests are parsed for a configured host.
  const host = URL.canParse(target.url) ? new URL(target.url).host.toLowerCase() : null
  const hostTracker = host === null ? null : await backend.trackerForHost(host)
  const parsed = parseIssueUrl(target.url, () => hostTracker)
  if (!parsed?.host || !parsed.owner || !parsed.repository || parsed.number === null) {
    return {
      error: 'This address is not a recognized issue URL.',
      code: 'invalid-target' as const,
    }
  }
  if (hostTracker === null) {
    return {
      error: `OpenWaggle does not know which issue tracker serves ${parsed.host}.`,
      code: 'unsupported' as const,
    }
  }
  if (parsed.tracker !== null && parsed.tracker !== hostTracker) {
    return {
      error: `${parsed.host} is configured for ${hostTracker}, not ${parsed.tracker}.`,
      code: 'unsupported' as const,
    }
  }
  const issueTarget: IssueTarget = {
    tracker: hostTracker,
    host: parsed.host,
    owner: parsed.owner,
    repository: parsed.repository,
    number: parsed.number,
  }
  return issueTarget
}

function sectionFailure(section: IssueSectionRequest, failure: IssueFailure) {
  if (section === 'detail') {
    return { section: 'detail', outcome: failure } satisfies IssueSectionRead
  }
  if (section === 'label-candidates') {
    return { section: 'label-candidates', outcome: failure } satisfies IssueSectionRead
  }
  if (section === 'assignee-candidates') {
    return { section: 'assignee-candidates', outcome: failure } satisfies IssueSectionRead
  }
  if (section.section === 'comments') {
    return { section: 'comments', outcome: failure } satisfies IssueSectionRead
  }
  return { section: 'image', outcome: failure } satisfies IssueSectionRead
}

function windowOk<T>(value: T) {
  const answer: IssueWindowAnswer<T> = { ok: true, value }
  return answer
}

function windowInvalid(invalid: string) {
  return { ok: false as const, invalid }
}

export async function readIssueFromWindow(
  target: LinkedIssueTarget,
  rawSection: unknown,
  backend: IssuePageBackend,
  rawOptions?: unknown,
) {
  const decodedSection = safeDecodeUnknown(issueSectionRequestSchema, rawSection)
  if (!decodedSection.success) {
    return windowInvalid('Invalid issue section request.')
  }
  const decodedOptions =
    rawOptions === undefined
      ? { success: true as const, data: {} }
      : safeDecodeUnknown(changeRequestReadOptionsSchema, rawOptions)
  if (!decodedOptions.success) {
    return windowInvalid('Invalid issue read options.')
  }

  const section = decodedSection.data
  const fresh = decodedOptions.data.fresh === true
  const resolved = await resolveIssueTarget(target, backend)
  if ('error' in resolved) {
    return windowOk<IssueSectionRead>(
      sectionFailure(section, { ok: false, code: resolved.code, message: resolved.error }),
    )
  }

  if (section === 'detail') {
    const projects = await backend.projects()
    const outcome = await backend.service<IssuePageDetail>(async (service) => {
      if (fresh) service.forget(resolved)
      const detail = await service.detail(resolved)
      if (!detail.ok) return detail
      const capabilities = service.capabilities(resolved.tracker)
      if (capabilities === null) {
        return {
          ok: false,
          code: 'unsupported',
          message: `No issue tracker for ${resolved.host}.`,
        }
      }
      const perms = capabilities.viewerPermissions ? await service.permissions(resolved) : null
      const projectPath = projectPathForIssue(
        projects,
        resolved.tracker,
        resolved.host,
        `${resolved.owner}/${resolved.repository}`,
      )
      return {
        ok: true,
        value: {
          detail: detail.value,
          permissions: perms?.ok ? perms.value : null,
          capabilities,
          projectPath,
        },
      }
    })
    return windowOk<IssueSectionRead>({ section: 'detail', outcome })
  }

  if (section === 'label-candidates') {
    const outcome = await backend.service((service) => service.labelCandidates(resolved))
    return windowOk<IssueSectionRead>({ section: 'label-candidates', outcome })
  }

  if (section === 'assignee-candidates') {
    const outcome = await backend.service((service) => service.assigneeCandidates(resolved))
    return windowOk<IssueSectionRead>({ section: 'assignee-candidates', outcome })
  }

  if (section.section === 'comments') {
    const outcome = await backend.service((service) => {
      if (fresh) service.forget(resolved)
      return service.comments(resolved, section.cursor ?? null)
    })
    return windowOk<IssueSectionRead>({ section: 'comments', outcome })
  }

  const outcome = await backend.service((service) =>
    service.image(resolved, { source: section.source, subjectId: section.subjectId }),
  )
  return windowOk<IssueSectionRead>({ section: 'image', outcome })
}

export async function readIssueTemplatesFromWindow(
  rawTarget: unknown,
  backend: IssuePageBackend,
  rawOptions?: unknown,
) {
  const decodedTarget = safeDecodeUnknown(issueRepositoryReadTargetSchema, rawTarget)
  if (!decodedTarget.success) {
    return windowInvalid('Invalid issue template target.')
  }
  const decodedOptions =
    rawOptions === undefined
      ? { success: true as const, data: {} }
      : safeDecodeUnknown(changeRequestReadOptionsSchema, rawOptions)
  if (!decodedOptions.success) {
    return windowInvalid('Invalid issue read options.')
  }
  const split = splitIssueRepository(decodedTarget.data.repository)
  if (split === null) {
    return windowOk<IssueOutcome<IssueTemplatesResult>>({
      ok: false,
      code: 'invalid-target',
      message: `"${decodedTarget.data.repository}" is not a valid repository path.`,
    })
  }
  const hostTracker = await backend.trackerForHost(decodedTarget.data.host)
  if (hostTracker !== decodedTarget.data.tracker) {
    return windowOk<IssueOutcome<IssueTemplatesResult>>({
      ok: false,
      code: 'unsupported',
      message:
        hostTracker === null
          ? `OpenWaggle does not know which issue tracker serves ${decodedTarget.data.host}.`
          : `${decodedTarget.data.host} is configured for ${hostTracker}, not ${decodedTarget.data.tracker}.`,
    })
  }
  const fresh = decodedOptions.data.fresh === true
  const target: IssueRepositoryTarget = {
    tracker: decodedTarget.data.tracker,
    host: decodedTarget.data.host,
    owner: split.owner,
    repository: split.repository,
  }
  const outcome = await backend.service((service) => {
    if (fresh) service.forgetRepository(target)
    return service.templates(target)
  })
  if (!outcome.ok) return windowOk<IssueOutcome<IssueTemplatesResult>>(outcome)
  const safeLinks = outcome.value.contactLinks.filter((link) => {
    if (!safeDecodeUnknown(issueContactLinkSchema, link).success) return false
    try {
      const parsed = new URL(link.url)
      return (
        parsed.protocol === 'https:' &&
        parsed.host.length > 0 &&
        !parsed.username &&
        !parsed.password
      )
    } catch {
      return false
    }
  })
  return windowOk<IssueOutcome<IssueTemplatesResult>>({
    ...outcome,
    value: { ...outcome.value, contactLinks: safeLinks },
  })
}
