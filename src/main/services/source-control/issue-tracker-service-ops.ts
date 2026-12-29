import type { ChangeRequestImage } from '@shared/types/change-request-page'
import type { IssueAssigneeCandidates, IssueLabelCandidates } from '@shared/types/issue-page'
import type {
  IssueCommentsPage,
  IssueDetail,
  IssueOutcome,
  IssuePage,
  IssueRepositoryTarget,
  IssueTarget,
  IssueTemplatesResult,
  IssueViewerPermissions,
} from '@shared/types/issue-tracker'
import type { IssueHostListInput, IssueListInput } from '../../ports/issue-tracker-driver'
import type { IssueServiceCore } from './issue-tracker-service-core'
import {
  invokeIssueDriver,
  issueHostListScope,
  issueItemScope,
  issueRepoListScope,
  issueRepoScope,
  issueSectionKey,
  issueVersion,
} from './issue-tracker-service-core'

function createIssuePrimaryReadOps(core: IssueServiceCore) {
  const listCache = core.sectionCache<IssuePage>()
  const hostListCache = core.sectionCache<IssuePage>()
  const detailCache = core.sectionCache<IssueDetail>(issueVersion)
  const commentsCache = core.sectionCache<IssueCommentsPage>()

  return {
    list: async (input: IssueListInput) => {
      const prepared = core.prepare(input.target.tracker, input.target.host, 'list issues', null)
      if (!('driver' in prepared)) return prepared
      const scope = issueRepoListScope(input.target)
      return core.readThrough(listCache, prepared, input.target, {
        key: issueSectionKey(scope, 'list', [
          input.state,
          input.limit,
          input.cursor ?? null,
          input.filters ?? null,
        ]),
        scope,
        options: {},
        onChanged: () => undefined,
        load: () =>
          invokeIssueDriver(prepared, input.target.host, 'list issues', (d) => d.list(input)),
      })
    },

    listInvolvingViewer: async (input: IssueHostListInput) => {
      const prepared = core.prepare(
        input.target.tracker,
        input.target.host,
        'list issues across the host',
        'hostWideList',
      )
      if (!('driver' in prepared)) return prepared
      const scope = issueHostListScope(input.target.tracker, input.target.host)
      return core.readThrough(hostListCache, prepared, null, {
        key: issueSectionKey(scope, 'host-list', [
          input.involvement,
          input.state,
          input.limit,
          input.cursor ?? null,
          input.filters ?? null,
        ]),
        scope,
        options: {},
        onChanged: () => undefined,
        load: () =>
          invokeIssueDriver(prepared, input.target.host, 'list issues across the host', (d) =>
            d.listInvolvingViewer?.(input),
          ),
      })
    },

    detail: async (target: IssueTarget) => {
      const prepared = core.prepareIssue(target, 'read an issue', null)
      if (!('driver' in prepared)) return prepared
      const scope = issueItemScope(target)
      let latestUrl: string | undefined
      return core.readThrough(detailCache, prepared, target, {
        key: issueSectionKey(scope, 'detail'),
        scope,
        options: {},
        load: async () => {
          const outcome = await invokeIssueDriver(prepared, target.host, 'read an issue', (d) =>
            d.detail(target),
          )
          if (outcome.ok) {
            latestUrl = outcome.value.url
            core.emitRead({ kind: 'detail', value: outcome.value })
          }
          return outcome
        },
        onChanged: () => {
          core.emitChange({
            target,
            number: target.number,
            ...(latestUrl === undefined ? {} : { url: latestUrl }),
            reason: 'read-changed',
          })
        },
      })
    },

    comments: async (target: IssueTarget, cursor: string | null = null) => {
      const prepared = core.prepareIssue(target, 'read issue comments', 'comments')
      if (!('driver' in prepared)) return prepared
      const scope = issueItemScope(target)
      return core.readThrough(commentsCache, prepared, target, {
        key: issueSectionKey(scope, 'comments', [cursor]),
        scope,
        options: {},
        onChanged: () => undefined,
        load: () =>
          invokeIssueDriver(prepared, target.host, 'read issue comments', (d) =>
            d.comments?.(target, cursor),
          ),
      })
    },
  }
}

function createIssueMetaReadOps(core: IssueServiceCore) {
  const permissionsCache = core.sectionCache<IssueViewerPermissions>()
  const labelCandidatesCache = core.sectionCache<IssueLabelCandidates>()
  const assigneeCandidatesCache = core.sectionCache<IssueAssigneeCandidates>()
  const templatesCache = core.sectionCache<IssueTemplatesResult>()

  return {
    permissions: async (target: IssueTarget) => {
      const prepared = core.prepareIssue(target, 'read issue permissions', 'viewerPermissions')
      if (!('driver' in prepared)) return prepared
      const scope = issueItemScope(target)
      return core.readThrough(permissionsCache, prepared, target, {
        key: issueSectionKey(scope, 'permissions'),
        scope,
        options: {},
        onChanged: () => undefined,
        load: () =>
          invokeIssueDriver(prepared, target.host, 'read issue permissions', (d) =>
            d.permissions?.(target),
          ),
      })
    },

    labelCandidates: async (target: IssueRepositoryTarget) => {
      const prepared = core.prepare(target.tracker, target.host, 'list issue labels', 'labels')
      if (!('driver' in prepared)) return prepared
      const scope = issueRepoScope(target)
      return core.readThrough(labelCandidatesCache, prepared, target, {
        key: issueSectionKey(scope, 'label-candidates'),
        scope,
        options: {},
        onChanged: () => undefined,
        load: () =>
          invokeIssueDriver(prepared, target.host, 'list issue labels', (d) =>
            d.labelCandidates?.(target),
          ),
      })
    },

    assigneeCandidates: async (target: IssueRepositoryTarget) => {
      const prepared = core.prepare(
        target.tracker,
        target.host,
        'list issue assignees',
        'assignees',
      )
      if (!('driver' in prepared)) return prepared
      const scope = issueRepoScope(target)
      return core.readThrough(assigneeCandidatesCache, prepared, target, {
        key: issueSectionKey(scope, 'assignee-candidates'),
        scope,
        options: {},
        onChanged: () => undefined,
        load: () =>
          invokeIssueDriver(prepared, target.host, 'list issue assignees', (d) =>
            d.assigneeCandidates?.(target),
          ),
      })
    },

    templates: async (target: IssueRepositoryTarget) => {
      const prepared = core.prepare(
        target.tracker,
        target.host,
        'read issue templates',
        'templates',
      )
      if (!('driver' in prepared)) return prepared
      const scope = issueRepoScope(target)
      return core.readThrough(templatesCache, prepared, target, {
        key: issueSectionKey(scope, 'templates'),
        scope,
        options: {},
        onChanged: () => undefined,
        load: () =>
          invokeIssueDriver(prepared, target.host, 'read issue templates', (d) =>
            d.templates?.(target),
          ),
      })
    },

    image: async (
      target: IssueTarget,
      input: { readonly source: string; readonly subjectId: string | null },
    ) => {
      const prepared = core.prepareIssue(target, 'read issue images', 'images')
      if (!('driver' in prepared)) return prepared
      const outcome: IssueOutcome<ChangeRequestImage> = await invokeIssueDriver(
        prepared,
        target.host,
        'read issue images',
        (d) => d.image?.(target, input),
      )
      return outcome
    },
  }
}

export function createIssueReadOps(core: IssueServiceCore) {
  return {
    ...createIssuePrimaryReadOps(core),
    ...createIssueMetaReadOps(core),
  }
}
