import type { IssueRepositoryTarget } from '@shared/types/issue-tracker'
import type { IssueTrackerDriver } from '../../../ports/issue-tracker-driver'
import {
  type GithubChangeRequestDriverOptions,
  withGithub,
  withGithubWrite,
} from './github-driver-context'
import { GITHUB_ISSUE_CAPABILITIES } from './github-issue-capabilities'
import { readGithubIssueImage } from './github-issue-driver-images'
import {
  readGithubHostIssues,
  readGithubIssueComments,
  readGithubIssueDetail,
  readGithubIssuePermissions,
  readGithubRepoIssues,
} from './github-issue-driver-reads'
import {
  commentGithubIssue,
  createGithubIssue,
  readGithubIssueAssigneeCandidates,
  readGithubIssueLabelCandidates,
  readGithubIssueTemplates,
  setGithubIssueAssignees,
  setGithubIssueLabels,
  setGithubIssueReaction,
  setGithubIssueState,
  updateGithubIssue,
  updateGithubIssueComment,
} from './github-issue-driver-writes'

function scopeOf(target: IssueRepositoryTarget) {
  return {
    host: target.host,
    repository: {
      provider: 'github' as const,
      host: target.host,
      owner: target.owner,
      repository: target.repository,
    },
    ...(target.preparesWrite === undefined ? {} : { preparesWrite: target.preparesWrite }),
    ...(target.background === undefined ? {} : { background: target.background }),
  }
}

export function createGithubIssueDriver(options: GithubChangeRequestDriverOptions) {
  const driver: IssueTrackerDriver = {
    id: 'github',
    capabilities: GITHUB_ISSUE_CAPABILITIES,
    list: (input) =>
      withGithub(options, scopeOf(input.target), (session) => readGithubRepoIssues(session, input)),
    listInvolvingViewer: (input) =>
      withGithub(options, { host: input.target.host, repository: null }, (session) =>
        readGithubHostIssues(session, input),
      ),
    detail: (target) =>
      withGithub(options, scopeOf(target), (session) => readGithubIssueDetail(session, target)),
    comments: (target, cursor) =>
      withGithub(options, scopeOf(target), (session) =>
        readGithubIssueComments(session, target, cursor),
      ),
    permissions: (target) =>
      withGithub(options, scopeOf(target), (session) =>
        readGithubIssuePermissions(session, target),
      ),
    image: (target, input) =>
      withGithub(options, scopeOf(target), (session) =>
        readGithubIssueImage(session, options.client, target, input),
      ),
    create: (target, input) =>
      withGithubWrite(options, scopeOf(target), (session) =>
        createGithubIssue(session, target, input),
      ),
    update: (target, input) =>
      withGithubWrite(options, scopeOf(target), (session) =>
        updateGithubIssue(session, target, input),
      ),
    setState: (target, input) =>
      withGithubWrite(options, scopeOf(target), (session) =>
        setGithubIssueState(session, target, input),
      ),
    comment: (target, body) =>
      withGithubWrite(options, scopeOf(target), (session) =>
        commentGithubIssue(session, target, body),
      ),
    updateComment: (target, input) =>
      withGithubWrite(options, scopeOf(target), (session) =>
        updateGithubIssueComment(session, target, input),
      ),
    setLabels: (target, input) =>
      withGithubWrite(options, scopeOf(target), (session) =>
        setGithubIssueLabels(session, target, input),
      ),
    labelCandidates: (target) =>
      withGithub(options, scopeOf(target), (session) =>
        readGithubIssueLabelCandidates(session, target),
      ),
    setAssignees: (target, input) =>
      withGithubWrite(options, scopeOf(target), (session) =>
        setGithubIssueAssignees(session, target, input),
      ),
    assigneeCandidates: (target) =>
      withGithub(options, scopeOf(target), (session) =>
        readGithubIssueAssigneeCandidates(session, target),
      ),
    setReaction: (target, input) =>
      withGithubWrite(options, scopeOf(target), (session) =>
        setGithubIssueReaction(session, target, input),
      ),
    templates: (target) =>
      withGithub(options, scopeOf(target), (session) => readGithubIssueTemplates(session, target)),
  }
  return driver
}
