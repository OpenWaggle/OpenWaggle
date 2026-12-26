import {
  type ChangeRequestCapabilities,
  type ChangeRequestOutcome,
  type ChangeRequestRepositoryTarget,
  type ChangeRequestTarget,
  NO_CHANGE_REQUEST_CAPABILITIES,
} from '@shared/types/change-request-driver'
import type { ChangeRequestDriver } from '../../../ports/change-request-driver'
import type { SourceApiClient } from './source-api-client'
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
import { readInvolvingViewer } from './source-driver-search'
import { readActivity } from './source-driver-activity'
import { readCommits } from './source-driver-commits'
import { readDiffFiles, readFileContents, readFilePatch } from './source-driver-files'

/*
 * The TanStack Source driver of the change-request contract (ADR 0098), over Source's REST API.
 * Each capability below is a method this file wires; the ones left off and why:
 *
 * - `viewerPermissions`: Source answers no per-request permissions, only `viewerCanAdminister`
 *   on the repository.
 * - `forkLookups`: a repository's `parent` and a fork's head owner were not seen in a live reply.
 * - `checkout`: the Host checks a request out with Git, not through the driver.
 * - `diffAtCommit`: the files and diff routes take no commit, so they answer the current head.
 * - `images`: ADR 0108 has the Host fetch only an image the item's rendered HTML shows, with no
 *   credential. Source answers Markdown only, and a private repository's attachments need the
 *   token, so neither rule can hold.
 */

export const TANSTACK_SOURCE_PROVIDER_ID = 'tanstack-source'

export const TANSTACK_SOURCE_CHANGE_REQUEST_CAPABILITIES: ChangeRequestCapabilities = {
  ...NO_CHANGE_REQUEST_CAPABILITIES,
  listStates: ['open', 'closed', 'merged', 'all'],
  hostWideList: true,
  hostListFilters: ['repositories', 'draft', 'labels', 'author'],
  activity: true,
  diff: true,
  commits: true,
  fileContents: true,
  defaultBranch: true,
  branchLookup: true,
}

export function createTanstackSourceChangeRequestDriver(
  options: TanstackSourceDriverOptions,
  client: SourceApiClient,
) {
  const scopeOf = (target: ChangeRequestRepositoryTarget, write = false) => {
    const scope: SourceScope = {
      host: target.repository.host,
      repository: target.repository,
      operation: write || target.preparesWrite === true ? 'write' : 'read',
    }
    return scope
  }
  /** A read of one request. */
  const read =
    <A extends unknown[], T>(
      run: (
        session: SourceSession,
        target: ChangeRequestTarget,
        ...args: A
      ) => Promise<ChangeRequestOutcome<T>>,
    ) =>
    (target: ChangeRequestTarget, ...args: A) =>
      withSource(options, client, scopeOf(target), (session) => run(session, target, ...args))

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
    summary: read(readSummary),
    detail: read(readDetail),
    activity: read(readActivity),
    diffFiles: read(readDiffFiles),
    filePatch: read(readFilePatch),
    fileContents: read(readFileContents),
    commits: read(readCommits),
    defaultBranch: (target) =>
      withSource(options, client, scopeOf(target), (session) => readDefaultBranch(session, target)),
    findForBranch: (target, ref) =>
      withSource(options, client, scopeOf(target), (session) =>
        findForBranch(session, target, ref),
      ),
  }
  return driver
}
