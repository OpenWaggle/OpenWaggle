import {
  type ChangeRequestCapabilities,
  type ChangeRequestOutcome,
  type ChangeRequestRepositoryTarget,
  NO_CHANGE_REQUEST_CAPABILITIES,
} from '@shared/types/change-request-driver'
import type { ChangeRequestDriver } from '../../../ports/change-request-driver'
import type { GitlabApi } from './gitlab-api-client'
import { readActivity } from './gitlab-driver-activity'
import { readCheckLogs, rerunChecks } from './gitlab-driver-check-runs'
import { readChecks } from './gitlab-driver-checks'
import { readCommits } from './gitlab-driver-commits'
import { readDiffFiles, readFileContents, readFilePatch } from './gitlab-driver-files'
import { readDiffFilesAtCommit, readFilePatchAtCommit } from './gitlab-driver-versions'
import { apiFor, type GitlabChangeRequestsOptions, guarded } from './gitlab-driver-context'
import { readPermissions } from './gitlab-driver-permissions'
import { readDetail, readProjectList, readSummary, readViewer } from './gitlab-driver-reads'
import {
  findForBranch,
  findForForkHead,
  readDefaultBranch,
  readForkParent,
} from './gitlab-driver-repository'

/*
 * The GitLab driver of the change-request contract (ADR 0098), with every call through `glab api`:
 * GraphQL where one document answers what several REST calls would, REST v4 for the rest. The
 * sign-in is glab's own for the host; OpenWaggle passes no token. Wording is "merge request".
 *
 * Off: `hostWideList` (the page lists GitLab per project), `viewedFilesOnHost` (GitLab keeps
 * viewed files in the browser only), `images` (ADR 0108 lets the Host fetch only from GitHub's
 * image hosts), `liveEvents`, and `checkout`, which stays `glab mr checkout`
 * on the CLI port, outside the driver.
 */

export const GITLAB_CHANGE_REQUEST_CAPABILITIES: ChangeRequestCapabilities = {
  ...NO_CHANGE_REQUEST_CAPABILITIES,
  listStates: ['open', 'closed', 'merged', 'all'],
  activity: true,
  checks: true,
  checkLogs: true,
  rerunChecks: true,
  diff: true,
  diffAtCommit: true,
  commits: true,
  fileContents: true,
  viewerPermissions: true,
  defaultBranch: true,
  branchLookup: true,
  forkLookups: true,
}

export function createGitlabChangeRequests(options: GitlabChangeRequestsOptions) {
  /** A call on the target's host, which never throws. */
  const on =
    <A extends unknown[], T, G extends ChangeRequestRepositoryTarget>(
      name: string,
      run: (api: GitlabApi, target: G, ...args: A) => Promise<ChangeRequestOutcome<T>>,
    ) =>
    (target: G, ...args: A) =>
      guarded(name, () => run(apiFor(options, target), target, ...args))()

  const driver: ChangeRequestDriver = {
    id: 'gitlab',
    capabilities: GITLAB_CHANGE_REQUEST_CAPABILITIES,
    viewer: on('viewer', (api) => readViewer(api)),
    list: (input) => guarded('list', () => readProjectList(apiFor(options, input.target), input))(),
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
    defaultBranch: on('defaultBranch', readDefaultBranch),
    findForBranch: on('findForBranch', findForBranch),
    forkParent: on('forkParent', readForkParent),
    findForForkHead: on('findForForkHead', findForForkHead),
  }
  return { driver }
}
