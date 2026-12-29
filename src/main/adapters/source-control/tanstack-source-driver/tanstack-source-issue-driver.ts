import type { IssueRepositoryTarget } from '@shared/types/issue-tracker'
import type { IssueTrackerDriver } from '../../../ports/issue-tracker-driver'
import type { SourceApiClient } from './source-api-client'
import { type TanstackSourceDriverOptions, withSource } from './source-driver-context'
import { TANSTACK_SOURCE_ISSUE_CAPABILITIES } from './tanstack-source-issue-capabilities'
import {
  readSourceHostIssues,
  readSourceIssueAssigneeCandidates,
  readSourceIssueComments,
  readSourceIssueDetail,
  readSourceIssueLabelCandidates,
  readSourceRepoIssues,
} from './tanstack-source-issue-driver-reads'
import {
  commentSourceIssue,
  createSourceIssue,
  setSourceIssueAssignees,
  setSourceIssueLabels,
  setSourceIssueState,
  updateSourceIssue,
  updateSourceIssueComment,
} from './tanstack-source-issue-driver-writes'

function scopeOf(target: IssueRepositoryTarget, operation: 'read' | 'write') {
  return {
    host: target.host,
    repository: {
      provider: 'tanstack-source' as const,
      host: target.host,
      owner: target.owner,
      repository: target.repository,
    },
    operation,
  }
}

export function createTanstackSourceIssueDriver(
  options: TanstackSourceDriverOptions,
  client: SourceApiClient,
) {
  const driver: IssueTrackerDriver = {
    id: 'tanstack-source',
    capabilities: TANSTACK_SOURCE_ISSUE_CAPABILITIES,
    list: (input) =>
      withSource(options, client, scopeOf(input.target, 'read'), (session) =>
        readSourceRepoIssues(session, input),
      ),
    listInvolvingViewer: (input) =>
      withSource(
        options,
        client,
        { host: input.target.host, repository: null, operation: 'read' },
        (session) => readSourceHostIssues(session, input),
      ),
    detail: (target) =>
      withSource(options, client, scopeOf(target, 'read'), (session) =>
        readSourceIssueDetail(session, target),
      ),
    comments: (target) =>
      withSource(options, client, scopeOf(target, 'read'), (session) =>
        readSourceIssueComments(session, target),
      ),
    create: (target, input) =>
      withSource(options, client, scopeOf(target, 'write'), (session) =>
        createSourceIssue(session, target, input),
      ),
    update: (target, input) =>
      withSource(options, client, scopeOf(target, 'write'), (session) =>
        updateSourceIssue(session, target, input),
      ),
    setState: (target, input) =>
      withSource(options, client, scopeOf(target, 'write'), (session) =>
        setSourceIssueState(session, target, input),
      ),
    comment: (target, body) =>
      withSource(options, client, scopeOf(target, 'write'), (session) =>
        commentSourceIssue(session, target, body),
      ),
    updateComment: (target, input) =>
      withSource(options, client, scopeOf(target, 'write'), (session) =>
        updateSourceIssueComment(session, target, input),
      ),
    setLabels: (target, input) =>
      withSource(options, client, scopeOf(target, 'write'), (session) =>
        setSourceIssueLabels(session, target, input),
      ),
    labelCandidates: (target) =>
      withSource(options, client, scopeOf(target, 'read'), (session) =>
        readSourceIssueLabelCandidates(session, target),
      ),
    setAssignees: (target, input) =>
      withSource(options, client, scopeOf(target, 'write'), (session) =>
        setSourceIssueAssignees(session, target, input),
      ),
    assigneeCandidates: (target) =>
      withSource(options, client, scopeOf(target, 'read'), (session) =>
        readSourceIssueAssigneeCandidates(session, target),
      ),
  }
  return driver
}
