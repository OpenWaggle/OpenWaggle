import type { IssueOutcome, IssueRepositoryTarget } from '@shared/types/issue-tracker'
import type { IssueTrackerDriver } from '../../../ports/issue-tracker-driver'
import { createGitlabApi, type GitlabApi } from './gitlab-api-client'
import { createHostFields } from './gitlab-api-fields'
import { createAccountNamer } from './gitlab-api-refusal'
import { type GitlabChangeRequestsOptions, guarded } from './gitlab-driver-context'
import { GITLAB_ISSUE_CAPABILITIES } from './gitlab-issue-capabilities'
import {
  readGitlabHostIssues,
  readGitlabIssueAssigneeCandidates,
  readGitlabIssueComments,
  readGitlabIssueDetail,
  readGitlabIssueLabelCandidates,
  readGitlabIssueTemplates,
  readGitlabRepoIssues,
} from './gitlab-issue-driver-reads'
import {
  commentGitlabIssue,
  createGitlabIssue,
  setGitlabIssueAssignees,
  setGitlabIssueLabels,
  setGitlabIssueReaction,
  setGitlabIssueState,
  updateGitlabIssue,
  updateGitlabIssueComment,
} from './gitlab-issue-driver-writes'

export function createGitlabIssueDriver(given: GitlabChangeRequestsOptions) {
  const options: GitlabChangeRequestsOptions = {
    ...given,
    hostFields: given.hostFields ?? createHostFields(),
  }
  const namedAccount = createAccountNamer(options.glab, options.now)
  const apiForHost = (host: string) =>
    createGitlabApi(options.glab, host, options.now, options.hostFields)

  const on =
    <A extends unknown[], T, G extends IssueRepositoryTarget>(
      name: string,
      run: (api: GitlabApi, target: G, ...args: A) => Promise<IssueOutcome<T>>,
    ) =>
    (target: G, ...args: A) =>
      guarded(name, async () =>
        namedAccount(await run(apiForHost(target.host), target, ...args), target.host),
      )()

  const driver: IssueTrackerDriver = {
    id: 'gitlab',
    capabilities: GITLAB_ISSUE_CAPABILITIES,
    list: (input) =>
      guarded('issue-list', async () =>
        namedAccount(
          await readGitlabRepoIssues(apiForHost(input.target.host), input),
          input.target.host,
        ),
      )(),
    listInvolvingViewer: (input) =>
      guarded('issue-host-list', async () =>
        namedAccount(
          await readGitlabHostIssues(apiForHost(input.target.host), input),
          input.target.host,
        ),
      )(),
    detail: on('issue-detail', readGitlabIssueDetail),
    comments: on('issue-comments', readGitlabIssueComments),
    create: on('issue-create', createGitlabIssue),
    update: on('issue-update', updateGitlabIssue),
    setState: on('issue-state', setGitlabIssueState),
    comment: on('issue-comment', commentGitlabIssue),
    updateComment: on('issue-update-comment', updateGitlabIssueComment),
    setLabels: on('issue-labels', setGitlabIssueLabels),
    labelCandidates: on('issue-label-candidates', readGitlabIssueLabelCandidates),
    setAssignees: on('issue-assignees', setGitlabIssueAssignees),
    assigneeCandidates: on('issue-assignee-candidates', readGitlabIssueAssigneeCandidates),
    setReaction: on('issue-reaction', setGitlabIssueReaction),
    templates: on('issue-templates', readGitlabIssueTemplates),
  }
  return driver
}
