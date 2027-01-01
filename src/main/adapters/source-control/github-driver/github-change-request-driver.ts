import {
  type ChangeRequestCapabilities,
  type ChangeRequestOutcome,
  type ChangeRequestRepositoryTarget,
  type ChangeRequestTarget,
  NO_CHANGE_REQUEST_CAPABILITIES,
} from '@shared/types/change-request-driver'
import type { ChangeRequestDriver } from '../../../ports/change-request-driver'
import { runAction } from './github-driver-actions'
import { readActivity } from './github-driver-activity'
import { readCheckLogs, readChecks } from './github-driver-checks'
import { readCommits } from './github-driver-commits'
import {
  type GithubChangeRequestDriverOptions,
  type GithubSession,
  withGithub,
  withGithubWrite,
} from './github-driver-context'
import {
  addComment,
  replyToThread,
  setReaction,
  setThreadResolved,
  submitReview,
  updateComment,
  updatePullRequest,
} from './github-driver-conversation'
import { createPullRequest } from './github-driver-create'
import {
  createGithubRepository,
  listGithubRepositoryOwners,
} from './github-driver-create-repository'
import { readDiffFiles, readFileContents, readFilePatch } from './github-driver-files'
import {
  readLabelCandidates,
  readReviewerCandidates,
  writeLabels,
  writeReviewers,
} from './github-driver-people'
import { createGithubCompares } from './github-driver-compares'
import { filesAtCommitReads } from './github-driver-files-at-commit'
import { readImage } from './github-driver-images'
import { createPullRequestNodeIds } from './github-driver-node-ids'
import { readPermissions } from './github-driver-permissions'
import { readDetail, readRepositoryList, readSummary, readViewer } from './github-driver-reads'
import { readHostRepositories } from './github-driver-repositories'
import { findForForkHead, readDefaultBranch, readForkParent } from './github-driver-repository'
import { rerunChecks } from './github-driver-rerun'
import { readInvolvingViewer } from './github-driver-search'
import { readViewedFiles, writeViewedFiles } from './github-driver-viewed'
import { approveWorkflowRuns } from './github-driver-workflow-approval'

/*
 * The GitHub driver of the change-request contract (ADR 0098), over the GitHub API client: GraphQL
 * for reads and most writes, REST for files, logs, re-runs, reviewers, labels and creation. It
 * serves github.com, `*.ghe.com` and GitHub Enterprise Server, where queries leave out the fields
 * an older server lacks and the answer carries those values as unknown.
 *
 * Off: `checkout`, which needs a working tree and Git rather than the API, and `liveEvents`:
 * GitHub pushes nothing a desktop client can hold open, so the service polls.
 */

export const GITHUB_CHANGE_REQUEST_CAPABILITIES: ChangeRequestCapabilities = {
  ...NO_CHANGE_REQUEST_CAPABILITIES,
  listStates: ['open', 'closed', 'merged', 'all'],
  hostWideList: true,
  hostListFilters: ['repositories', 'draft', 'labels', 'author', 'checks'],
  activity: true,
  checks: true,
  listChecks: true,
  checkLogs: true,
  rerunChecks: true,
  approveWorkflowRuns: true,
  diff: true,
  diffAtCommit: true,
  commits: true,
  fileContents: true,
  viewedFilesOnHost: true,
  viewerPermissions: true,
  images: true,
  actions: [
    'merge',
    'ready',
    'draft',
    'close',
    'reopen',
    'delete-branch',
    'update-branch',
    'enable-auto-merge',
    'disable-auto-merge',
  ],
  mergeMethods: ['merge', 'squash', 'rebase'],
  updateBranchMethods: ['merge', 'rebase'],
  edit: true,
  editBase: true,
  comment: true,
  editComment: true,
  threadReplies: true,
  resolveThreads: true,
  reactions: true,
  reviewVerdicts: ['comment', 'approve', 'request-changes'],
  lineComments: true,
  reviewers: true,
  labels: true,
  create: true,
  draftRequests: true,
  defaultBranch: true,
  forkLookups: true,
  hostRepositoryList: true,
  createRepository: true,
}

export function createGithubChangeRequestDriver(given: GithubChangeRequestDriverOptions) {
  const options: GithubChangeRequestDriverOptions = {
    ...given,
    nodeIds: given.nodeIds ?? createPullRequestNodeIds(),
  }
  const atCommit = filesAtCommitReads(given.compares ?? createGithubCompares())
  const scopeOf = (target: ChangeRequestRepositoryTarget) => ({
    host: target.repository.host,
    repository: target.repository,
    preparesWrite: target.preparesWrite === true,
    background: target.background === true,
  })
  /** A read of one repository or request. */
  const read =
    <A extends unknown[], T>(
      run: (
        session: GithubSession,
        target: ChangeRequestTarget,
        ...args: A
      ) => Promise<ChangeRequestOutcome<T>>,
    ) =>
    (target: ChangeRequestTarget, ...args: A) =>
      withGithub(options, scopeOf(target), (session) => run(session, target, ...args))
  /** A write to one request. */
  const write =
    <A extends unknown[], T>(
      run: (
        session: GithubSession,
        target: ChangeRequestTarget,
        ...args: A
      ) => Promise<ChangeRequestOutcome<T>>,
    ) =>
    (target: ChangeRequestTarget, ...args: A) =>
      withGithubWrite(options, scopeOf(target), (session) => run(session, target, ...args))

  const driver: ChangeRequestDriver = {
    id: 'github',
    capabilities: GITHUB_CHANGE_REQUEST_CAPABILITIES,
    viewer: (target) => withGithub(options, scopeOf(target), readViewer),
    list: (input) =>
      withGithub(options, scopeOf(input.target), (session) => readRepositoryList(session, input)),
    listInvolvingViewer: (input) =>
      withGithub(options, { host: input.target.host, repository: null }, (session) =>
        readInvolvingViewer(session, input),
      ),
    listRepositories: (input) =>
      withGithub(options, { host: input.target.host, repository: null }, (session) =>
        readHostRepositories(session, input),
      ),
    summary: read(readSummary),
    detail: read(readDetail),
    activity: read(readActivity),
    checks: read(readChecks),
    checkLogs: read(readCheckLogs),
    rerunChecks: write(rerunChecks),
    approveWorkflowRuns: write(approveWorkflowRuns),
    diffFiles: read(readDiffFiles),
    diffFilesAtCommit: read(atCommit.diffFiles),
    filePatchAtCommit: read(atCommit.filePatch),
    commits: read(readCommits),
    image: (target, input) =>
      withGithub(options, scopeOf(target), (session) =>
        readImage(session, options.client, target, input),
      ),
    filePatch: read(readFilePatch),
    fileContents: read(readFileContents),
    viewedFiles: read(readViewedFiles),
    setViewedFiles: write(writeViewedFiles),
    permissions: read(readPermissions),
    runAction: write(runAction),
    update: write(updatePullRequest),
    comment: write(addComment),
    updateComment: write(updateComment),
    replyToThread: write(replyToThread),
    setThreadResolved: write(setThreadResolved),
    setReaction: write(setReaction),
    submitReview: write(submitReview),
    reviewerCandidates: read(readReviewerCandidates),
    setReviewers: write(writeReviewers),
    labelCandidates: read(readLabelCandidates),
    setLabels: write(writeLabels),
    create: (target, payload) =>
      withGithubWrite(options, scopeOf(target), (session) =>
        createPullRequest(session, target, payload),
      ),
    defaultBranch: (target) =>
      withGithub(options, scopeOf(target), (session) => readDefaultBranch(session, target)),
    forkParent: (target) =>
      withGithub(options, scopeOf(target), (session) => readForkParent(session, target)),
    findForForkHead: (target, head) =>
      withGithub(options, scopeOf(target), (session) => findForForkHead(session, target, head)),
    listRepositoryOwners: (target) =>
      withGithubWrite(options, { host: target.host, repository: null }, listGithubRepositoryOwners),
    createRepository: (target, input) =>
      withGithubWrite(options, { host: target.host, repository: null }, (session) =>
        createGithubRepository(session, input),
      ),
  }
  return driver
}
