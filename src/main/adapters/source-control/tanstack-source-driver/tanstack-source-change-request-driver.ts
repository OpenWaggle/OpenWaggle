import type {
  ChangeRequestOutcome,
  ChangeRequestRepositoryTarget,
  ChangeRequestTarget,
} from '@shared/types/change-request-driver'
import type { ChangeRequestDriver } from '../../../ports/change-request-driver'
import type { SourceApiClient } from './source-api-client'
import {
  TANSTACK_SOURCE_CHANGE_REQUEST_CAPABILITIES,
  TANSTACK_SOURCE_PROVIDER_ID,
} from './tanstack-source-capabilities'
import {
  type SourceScope,
  type SourceSession,
  type TanstackSourceDriverOptions,
  withSource,
} from './source-driver-context'
import {
  findForBranch,
  readDefaultBranch,
  readDetail,
  readRepositoryList,
  readSummary,
  readViewer,
} from './source-driver-reads'
import { readHostRepositories } from './source-driver-repositories'
import { readInvolvingViewer } from './source-driver-search'
import { readActivity } from './source-driver-activity'
import { readCheckLogs, readChecks, rerunChecks } from './source-driver-checks'
import { readCommits } from './source-driver-commits'
import { runAction } from './source-driver-actions'
import {
  addComment,
  replyToThread,
  setThreadResolved,
  submitReview,
  updateComment,
  updatePullRequest,
} from './source-driver-conversation'
import { createPullRequest } from './source-driver-create'
import {
  createSourceRepository,
  listSourceRepositoryOwners,
} from './source-driver-create-repository'
import { followSourceEvents, REAL_TIMING } from './source-driver-events'
import {
  readLabelCandidates,
  readReviewerCandidates,
  writeLabels,
  writeReviewers,
} from './source-driver-people'
import { readDiffFiles, readFileContents, readFilePatch } from './source-driver-files'
import { createPullMemory } from './source-driver-pull-memory'

/*
 * The TanStack Source driver of the change-request contract (ADR 0098), over Source's REST API.
 * Each capability below is a method this file wires; the ones left off and why:
 *
 * - `viewerPermissions`: Source answers no per-request permissions, only `viewerCanAdminister`
 *   on the repository.
 * - `forkLookups`: a repository's `parent` and a fork's head owner were not seen in a live reply.
 * - `reactions`: Source's reactions are MCP tools with no documented REST route.
 * - `viewedFilesOnHost`: Source keeps no viewed-file marks.
 * - `listChecks`: Source's list and search rows carry no checks rollup, only the head commit, so
 *   every row says `unknown`. A row's rollup would cost one `check-runs` read per row.
 * - `enable-auto-merge`: Source's auto-merge takes no head, so a push after it is turned on would
 *   merge unseen. `disable-auto-merge` is on: it needs no pin.
 * - `delete-branch`: Source deletes a head branch only within a merge, which the contract's merge
 *   cannot ask for, and documents no route that deletes a branch or ref.
 * - `checkout`: the Host checks a request out with Git, not through the driver.
 * - `diffAtCommit`: the files and diff routes take no commit. A live read with `commit`, `sha`,
 *   `ref`, `head` or `version` set answered the current head each time, so none is relied on.
 * - `images`: ADR 0108 has the Host fetch only an image the item's rendered HTML shows, with no
 *   credential. Source answers Markdown only, and a private repository's attachments need the
 *   token, so neither rule can hold.
 */

export { TANSTACK_SOURCE_CHANGE_REQUEST_CAPABILITIES } from './tanstack-source-capabilities'

export function createTanstackSourceChangeRequestDriver(
  options: TanstackSourceDriverOptions,
  client: SourceApiClient,
) {
  const pulls = createPullMemory(options.now ?? Date.now)
  const scopeOf = (target: ChangeRequestRepositoryTarget, write = false) => {
    const scope: SourceScope = {
      host: target.repository.host,
      repository: target.repository,
      operation: write || target.preparesWrite === true ? 'write' : 'read',
      pulls,
    }
    return scope
  }
  const bound =
    (write: boolean) =>
    <A extends unknown[], T>(
      run: (
        session: SourceSession,
        target: ChangeRequestTarget,
        ...args: A
      ) => Promise<ChangeRequestOutcome<T>>,
    ) =>
    (target: ChangeRequestTarget, ...args: A) => {
      const read = () =>
        withSource(options, client, scopeOf(target, write), (session) =>
          run(session, target, ...args),
        )
      if (!write) return read()
      // A write forgets what was read of its request, so nothing after it answers the state before.
      const ended = pulls.forget(target)
      return read().finally(ended)
    }
  /** A read of one request. */
  const read = bound(false)
  /** A write to one request: its credential is asked for a write, never a read's. */
  const write = bound(true)

  const driver: ChangeRequestDriver = {
    id: TANSTACK_SOURCE_PROVIDER_ID,
    capabilities: TANSTACK_SOURCE_CHANGE_REQUEST_CAPABILITIES,
    viewer: (target) => withSource(options, client, scopeOf(target), readViewer),
    list: (input) =>
      withSource(options, client, scopeOf(input.target), (session) =>
        readRepositoryList(session, input),
      ),
    listInvolvingViewer: (input) =>
      withSource(
        options,
        client,
        { host: input.target.host, repository: null, operation: 'read' },
        (session) => readInvolvingViewer(session, input),
      ),
    listRepositories: (input) =>
      withSource(
        options,
        client,
        { host: input.target.host, repository: null, operation: 'read' },
        (session) => readHostRepositories(session, input),
      ),
    summary: read(readSummary),
    detail: read(readDetail),
    activity: read(readActivity),
    checks: read(readChecks),
    checkLogs: read(readCheckLogs),
    rerunChecks: write(rerunChecks),
    diffFiles: read(readDiffFiles),
    filePatch: read(readFilePatch),
    fileContents: read(readFileContents),
    commits: read(readCommits),
    runAction: write(runAction),
    update: write(updatePullRequest),
    comment: write(addComment),
    updateComment: write(updateComment),
    replyToThread: write(replyToThread),
    setThreadResolved: write(setThreadResolved),
    submitReview: write(submitReview),
    reviewerCandidates: read(readReviewerCandidates),
    setReviewers: write(writeReviewers),
    labelCandidates: read(readLabelCandidates),
    setLabels: write(writeLabels),
    create: (target, payload) =>
      withSource(options, client, scopeOf(target, true), (session) =>
        createPullRequest(session, target, payload),
      ),
    defaultBranch: (target) =>
      withSource(options, client, scopeOf(target), (session) => readDefaultBranch(session, target)),
    subscribeEvents: (target, onChange) =>
      followSourceEvents(options, REAL_TIMING, target, onChange),
    findForBranch: (target, ref) =>
      withSource(options, client, scopeOf(target), (session) =>
        findForBranch(session, target, ref),
      ),
    listRepositoryOwners: (target) =>
      withSource(
        options,
        client,
        { host: target.host, repository: null, operation: 'write' },
        listSourceRepositoryOwners,
      ),
    createRepository: (target, input) =>
      withSource(
        options,
        client,
        { host: target.host, repository: null, operation: 'write' },
        (session) => createSourceRepository(session, input),
      ),
  }
  return driver
}
