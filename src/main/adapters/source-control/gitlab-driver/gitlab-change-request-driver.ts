import type {
  ChangeRequestActionInput,
  ChangeRequestOutcome,
  ChangeRequestRepositoryTarget,
  ChangeRequestTarget,
} from '@shared/types/change-request-driver'
import type { ChangeRequestDriver } from '../../../ports/change-request-driver'
import { createGitlabApi, type GitlabApi } from './gitlab-api-client'
import { createAccountNamer } from './gitlab-api-refusal'
import { createHostFields } from './gitlab-api-fields'
import { GITLAB_CHANGE_REQUEST_CAPABILITIES } from './gitlab-capabilities'
import { createGitlabIssueDriver } from './gitlab-issue-driver'
import { runAction } from './gitlab-driver-actions'
import { readActivity } from './gitlab-driver-activity'
import { readCheckLogs, rerunChecks } from './gitlab-driver-check-runs'
import { readChecks } from './gitlab-driver-checks'
import { readCommits } from './gitlab-driver-commits'
import {
  addComment,
  replyToThread,
  setReaction,
  setThreadResolved,
  updateComment,
  updateMergeRequest,
} from './gitlab-driver-conversation'
import { createMergeRequest } from './gitlab-driver-create'
import {
  createGitlabRepository,
  listGitlabRepositoryOwners,
} from './gitlab-driver-create-repository'
import { readDiffFiles, readFileContents, readFilePatch } from './gitlab-driver-files'
import { submitReview } from './gitlab-driver-review'
import { readDiffFilesAtCommit, readFilePatchAtCommit } from './gitlab-driver-versions'
import { apiFor, type GitlabChangeRequestsOptions, guarded } from './gitlab-driver-context'
import {
  readLabelCandidates,
  readReviewerCandidates,
  writeLabels,
  writeReviewers,
} from './gitlab-driver-people'
import { createHostListForms, readInvolvingViewer } from './gitlab-driver-host-list'
import { readPermissions } from './gitlab-driver-permissions'
import { readDetail, readProjectList, readSummary, readViewer } from './gitlab-driver-reads'
import { readHostRepositories } from './gitlab-driver-repositories'
import {
  findForBranch,
  findForForkHead,
  readDefaultBranch,
  readForkParent,
} from './gitlab-driver-repository'

/*
 * The GitLab driver of the change-request contract (ADR 0098), with every call through `glab api`:
 * GraphQL where one document answers what several REST calls would, REST v4 for the rest. The
 * sign-in is glab's own for the host; OpenWaggle passes no token. Wording is "merge request". A
 * call that ends in a failure the account may explain names that account (`createAccountNamer`).
 *
 * `hostWideList` reads `currentUser`'s lists (`gitlab-driver-host-list.ts`).
 *
 * Off: `viewedFilesOnHost` (GitLab keeps viewed files in the browser only), `images` (ADR 0108 lets the Host fetch only from GitHub's
 * image hosts) and `liveEvents`.
 *
 * Checkout is not the driver's: it stays `glab mr checkout` on the CLI port (ADR 0098), which
 * the Host calls with a working tree. Nothing here needs one, so `needsCheckout` is absent: every
 * call names the project by its path and the host by `--hostname`, and the runner gets no working
 * directory, so a target without `workingPath` is read like any other and the service may cache it.
 */

export { GITLAB_CHANGE_REQUEST_CAPABILITIES } from './gitlab-capabilities'

export function createGitlabChangeRequests(given: GitlabChangeRequestsOptions) {
  // Which later fields each host lacks, so an older host is asked once in the long form.
  const options: GitlabChangeRequestsOptions = {
    ...given,
    hostFields: given.hostFields ?? createHostFields(),
  }
  const namedAccount = createAccountNamer(options.glab, options.now)
  /** A call on the target's host, which never throws. */
  const on =
    <A extends unknown[], T, G extends ChangeRequestRepositoryTarget>(
      name: string,
      run: (api: GitlabApi, target: G, ...args: A) => Promise<ChangeRequestOutcome<T>>,
    ) =>
    (target: G, ...args: A) =>
      guarded(name, async () =>
        namedAccount(await run(apiFor(options, target), target, ...args), target.repository.host),
      )()

  // Which list arguments each host refused, so an older host is asked once in the long form.
  const hostListForms = createHostListForms()

  const driver: ChangeRequestDriver = {
    id: 'gitlab',
    capabilities: GITLAB_CHANGE_REQUEST_CAPABILITIES,
    viewer: on('viewer', (api) => readViewer(api)),
    list: (input) =>
      guarded('list', async () =>
        namedAccount(
          await readProjectList(apiFor(options, input.target), input),
          input.target.repository.host,
        ),
      )(),
    listInvolvingViewer: (input) =>
      guarded('listInvolvingViewer', async () =>
        namedAccount(
          await readInvolvingViewer(
            createGitlabApi(options.glab, input.target.host, options.now, options.hostFields),
            hostListForms,
            input,
          ),
          input.target.host,
        ),
      )(),
    listRepositories: (input) =>
      guarded('listRepositories', async () =>
        namedAccount(
          await readHostRepositories(
            createGitlabApi(options.glab, input.target.host, options.now, options.hostFields),
            input,
          ),
          input.target.host,
        ),
      )(),
    summary: on('summary', readSummary),
    detail: on('detail', readDetail),
    activity: on('activity', readActivity),
    checks: on('checks', readChecks),
    checkLogs: on('checkLogs', readCheckLogs),
    rerunChecks: on('rerunChecks', rerunChecks),
    diffFiles: on('diffFiles', readDiffFiles),
    filePatch: on('filePatch', readFilePatch),
    diffFilesAtCommit: on('diffFilesAtCommit', readDiffFilesAtCommit),
    filePatchAtCommit: on('filePatchAtCommit', readFilePatchAtCommit),
    fileContents: on('fileContents', readFileContents),
    commits: on('commits', readCommits),
    permissions: on('permissions', readPermissions),
    runAction: on(
      'runAction',
      (api, target: ChangeRequestTarget, input: ChangeRequestActionInput) =>
        runAction(api, target, input, options),
    ),
    update: on('update', updateMergeRequest),
    comment: on('comment', addComment),
    updateComment: on('updateComment', updateComment),
    replyToThread: on('replyToThread', replyToThread),
    setThreadResolved: on('setThreadResolved', setThreadResolved),
    setReaction: on('setReaction', setReaction),
    submitReview: on('submitReview', submitReview),
    reviewerCandidates: on('reviewerCandidates', readReviewerCandidates),
    setReviewers: on('setReviewers', writeReviewers),
    labelCandidates: on('labelCandidates', readLabelCandidates),
    setLabels: on('setLabels', writeLabels),
    create: on('create', createMergeRequest),
    defaultBranch: on('defaultBranch', readDefaultBranch),
    findForBranch: on('findForBranch', findForBranch),
    forkParent: on('forkParent', readForkParent),
    findForForkHead: on('findForForkHead', findForForkHead),
    listRepositoryOwners: (target) =>
      guarded('listRepositoryOwners', async () =>
        namedAccount(
          await listGitlabRepositoryOwners(
            createGitlabApi(options.glab, target.host, options.now, options.hostFields),
          ),
          target.host,
        ),
      )(),
    createRepository: (target, input) =>
      guarded('createRepository', async () =>
        namedAccount(
          await createGitlabRepository(
            createGitlabApi(options.glab, target.host, options.now, options.hostFields),
            input,
          ),
          target.host,
        ),
      )(),
  }
  const issueDriver = createGitlabIssueDriver(options)
  return { driver, issueDriver }
}
