/**
 * What the main bundle calls of the GitHub change-request module (github-change-requests-module.ts):
 * the GitHub API client and the driver over it, composed with what the driver does not hold itself
 * yet (a branch's request, a token's account). In a built app this module and everything it
 * imports live in the emitted file, which the main bundle loads on first use.
 */
import { Schema } from '@shared/schema'
import type {
  ChangeRequestFailure,
  ChangeRequestOutcome,
  ChangeRequestRepositoryTarget,
} from '@shared/types/change-request-driver'
import type { ChangeRequestSummary } from '@shared/types/change-request-hosted'
import type { ChangeRequestDriver } from '../../../ports/change-request-driver'
import type { IssueTrackerDriver } from '../../../ports/issue-tracker-driver'
import type {
  SourceControlCliProviderId,
  SourceControlProvider,
} from '../../../ports/source-control-provider'
import { createGithubProvider, type SourceControlProviderOptions } from '../gh-cli-adapter'
import { createGitlabProvider } from '../glab-cli-adapter'
import { createGithubApiClient, type GithubApiClient } from '../github-api/github-api-client'
import type { GithubApiFetch } from '../github-api/github-api-http'
import { createGithubChangeRequestDriver } from '../github-driver/github-change-request-driver'
import { createGithubIssueDriver } from '../github-driver/github-issue-driver'
import type { GithubCredentialFor } from '../github-driver/github-driver-context'
import { createGithubCompares } from '../github-driver/github-driver-compares'
import { createPullRequestNodeIds } from '../github-driver/github-driver-node-ids'
import {
  githubChangeRequestFailure,
  githubCredentialUse,
  repositoryNotVisible,
} from '../github-driver/github-driver-failure'
import { createAccountRetryingDriver, type GithubAccountReadOptions } from './github-account-reads'
import { lazyChangeRequestDriver } from '../../../services/source-control/change-request-lazy-driver'
import { lazyIssueTrackerDriver } from '../../../services/source-control/issue-tracker-lazy-driver'
import { GITLAB_CHANGE_REQUEST_CAPABILITIES } from '../gitlab-driver/gitlab-capabilities'
import { GITLAB_ISSUE_CAPABILITIES } from '../gitlab-driver/gitlab-issue-capabilities'
import {
  TANSTACK_SOURCE_CHANGE_REQUEST_CAPABILITIES,
  TANSTACK_SOURCE_PROVIDER_ID,
} from '../tanstack-source-driver/tanstack-source-capabilities'
import { TANSTACK_SOURCE_ISSUE_CAPABILITIES } from '../tanstack-source-driver/tanstack-source-issue-capabilities'

export interface GithubChangeRequestsOptions {
  readonly fetch: GithubApiFetch
  readonly credentialFor: GithubCredentialFor
  /** GitHub answered 401 to `token`: the caller drops it from its credential cache. */
  readonly onUnauthorized: (host: string, token: string) => void
  /**
   * The gh accounts a read may try when the first cannot see the repository, and how the one that
   * could is remembered (ADR 0048). Without it a read uses only the resolver's choice.
   */
  readonly accounts?: GithubAccountReadOptions
}

/** How many requests of one head branch a page holds. */
const BRANCH_CANDIDATES = 20
/**
 * How many pages are read for the repository's own request. GitHub filters by branch name only,
 * so forks with a branch of the same name (`patch-1`) fill pages before it.
 */
const MAX_BRANCH_PAGES = 5

const BranchReply = Schema.Struct({
  repository: Schema.NullOr(
    Schema.Struct({
      pullRequests: Schema.Struct({
        pageInfo: Schema.optionalKey(
          Schema.Struct({ hasNextPage: Schema.Boolean, endCursor: Schema.NullOr(Schema.String) }),
        ),
        nodes: Schema.Array(
          Schema.NullOr(
            Schema.Struct({
              number: Schema.Number,
              state: Schema.String,
              headRepositoryOwner: Schema.NullOr(Schema.Struct({ login: Schema.String })),
            }),
          ),
        ),
      }),
    }),
  ),
})

const ViewerReply = Schema.Struct({ viewer: Schema.Struct({ login: Schema.String }) })

function failure(code: ChangeRequestFailure['code'], message: string) {
  const value: ChangeRequestFailure = { ok: false, code, message }
  return value
}

function readBranchPage(
  client: GithubApiClient,
  token: string,
  target: ChangeRequestRepositoryTarget,
  ref: string,
  after: string | null,
) {
  const { repository } = target
  return client.graphql(
    { host: repository.host, token },
    {
      operationName: 'BranchPullRequests',
      query: `query BranchPullRequests($owner: String!, $name: String!, $ref: String!, $after: String) {
        repository(owner: $owner, name: $name) {
          pullRequests(headRefName: $ref, states: [OPEN, CLOSED, MERGED], first: ${BRANCH_CANDIDATES}, after: $after, orderBy: { field: CREATED_AT, direction: DESC }) {
            pageInfo { hasNextPage endCursor }
            nodes { number state headRepositoryOwner { login } }
          }
        }
      }`,
      variables: { owner: repository.owner, name: repository.repository, ref, after },
      schema: BranchReply,
      repeatable: true,
    },
  )
}

/**
 * The number of the request whose head is `ref` in the repository itself (not a fork with a
 * branch of the same name): the open one, otherwise the most recently created of any state, as
 * `gh pr view <branch>` picks it.
 */
async function branchRequestNumber(
  client: GithubApiClient,
  credentialFor: GithubCredentialFor,
  target: ChangeRequestRepositoryTarget,
  ref: string,
) {
  const { repository } = target
  const credential = await credentialFor({
    host: repository.host,
    repository,
    // The same account as the summary read that follows it.
    operation: target.preparesWrite === true ? 'write' : 'read',
  })
  if (!credential.ok) return credential
  const use = githubCredentialUse(repository.host, credential)
  const owner = repository.owner.toLowerCase()
  let after: string | null = null
  for (let page = 0; page < MAX_BRANCH_PAGES; page++) {
    const reply = await readBranchPage(client, credential.token, target, ref, after)
    if (!reply.ok) return githubChangeRequestFailure(reply.failure, use, false)
    // A repository withheld for SAML or a missing permission is not "no pull request".
    if (reply.value.forbidden !== null) {
      return githubChangeRequestFailure(reply.value.forbidden, use, false)
    }
    // GitHub answers a repository the account cannot see as null: not "no pull request" either,
    // and the answer that lets a gh sign-in try its other accounts (ADR 0048).
    if (reply.value.data.repository === null) return repositoryNotVisible(use, repository)
    const { nodes, pageInfo } = reply.value.data.repository.pullRequests
    const own = nodes.flatMap((node) =>
      node !== null && node.headRepositoryOwner?.login.toLowerCase() === owner ? [node] : [],
    )
    const chosen = own.find((node) => node.state === 'OPEN') ?? own[0]
    if (chosen !== undefined) {
      const found: ChangeRequestOutcome<number> = { ok: true, value: chosen.number }
      return found
    }
    if (pageInfo?.hasNextPage !== true) break
    after = pageInfo.endCursor
  }
  // Past the last page read, the answer is "none", as `gh pr view` gives after its only page.
  return failure('no-change-request', `No pull request comes from the branch ${ref}.`)
}

/** The account a token signs in as on `host`, or GitHub's reason for refusing it (never the token). */
async function tokenLogin(client: GithubApiClient, host: string, token: string) {
  const reply = await client.graphql(
    { host, token },
    {
      operationName: 'Viewer',
      query: 'query Viewer { viewer { login } }',
      variables: {},
      schema: ViewerReply,
      repeatable: true,
    },
  )
  if (reply.ok) return { ok: true as const, login: reply.value.data.viewer.login }
  // Settings shows this under the field the token was pasted into, so it speaks of that token.
  const message =
    reply.failure.kind === 'unauthenticated'
      ? 'GitHub did not accept this token. It may be incomplete, expired or revoked.'
      : reply.failure.message
  return { ok: false as const, message }
}

/** The GitHub driver of the change-request contract, and a token check for Settings. */
export function createGithubChangeRequests(options: GithubChangeRequestsOptions) {
  const client = createGithubApiClient({
    fetch: options.fetch,
    onUnauthorized: options.onUnauthorized,
  })
  // One cache for every driver made here: the account-retrying driver makes one per read attempt,
  // and a node id is the same whichever account read it.
  const nodeIds = createPullRequestNodeIds()
  // Keyed by account, so a retry as another account reads its own comparison.
  const compares = createGithubCompares()
  const driverFor = (credentialFor: GithubCredentialFor, over: GithubApiClient) => {
    const base = createGithubChangeRequestDriver({
      client: over,
      credentialFor,
      nodeIds,
      compares,
    })
    const driver: ChangeRequestDriver = {
      ...base,
      capabilities: { ...base.capabilities, branchLookup: true },
      findForBranch: async (target, ref) => {
        const number = await branchRequestNumber(over, credentialFor, target, ref)
        if (!number.ok) return number
        const summary: ChangeRequestOutcome<ChangeRequestSummary> = await base.summary({
          ...target,
          number: number.value,
        })
        return summary
      },
    }
    return driver
  }
  const driver =
    options.accounts === undefined
      ? driverFor(options.credentialFor, client)
      : createAccountRetryingDriver({
          credentialFor: options.credentialFor,
          client,
          driverFor,
          accounts: options.accounts,
        })
  const issueDriver = createGithubIssueDriver({
    client,
    credentialFor: options.credentialFor,
  })
  return {
    driver,
    issueDriver,
    tokenLogin: (host: string, token: string) => tokenLogin(client, host, token),
  }
}

export type GithubChangeRequests = ReturnType<typeof createGithubChangeRequests>

/*
 * The change-request service lives in this module too, so it is not part of the main bundle that
 * every process reads at startup (github-change-requests-module.ts). Any provider's first call
 * loads it, and with it this file; the GitHub driver object is made for a GitHub call only.
 */
export { createChangeRequestService } from '../../../services/source-control/change-request-service'
export { createIssueTrackerService } from '../../../services/source-control/issue-tracker-service'

/**
 * The TanStack Source driver, registered by its declared capabilities; `load` brings its own lazy
 * module on the first call (ADR 0109), so a GitHub call never loads it.
 */
export function lazyTanstackSourceDriver(load: () => Promise<ChangeRequestDriver>) {
  return lazyChangeRequestDriver(
    { id: TANSTACK_SOURCE_PROVIDER_ID, capabilities: TANSTACK_SOURCE_CHANGE_REQUEST_CAPABILITIES },
    load,
  )
}

/** The GitLab driver, registered the same way (ADR 0109). */
export function lazyGitlabDriver(load: () => Promise<ChangeRequestDriver>) {
  return lazyChangeRequestDriver(
    { id: 'gitlab', capabilities: GITLAB_CHANGE_REQUEST_CAPABILITIES },
    load,
  )
}

export function lazyTanstackSourceIssueDriver(load: () => Promise<IssueTrackerDriver>) {
  return lazyIssueTrackerDriver(
    { id: TANSTACK_SOURCE_PROVIDER_ID, capabilities: TANSTACK_SOURCE_ISSUE_CAPABILITIES },
    load,
  )
}

export function lazyGitlabIssueDriver(load: () => Promise<IssueTrackerDriver>) {
  return lazyIssueTrackerDriver({ id: 'gitlab', capabilities: GITLAB_ISSUE_CAPABILITIES }, load)
}

/**
 * The gh or glab CLI adapter bound to one repository (ADR 0012). The main bundle's provider
 * (`getSourceControlProvider`, ../index.ts) builds it here on the first call of one of its methods.
 */
export function createCliSourceControlProvider(
  id: SourceControlCliProviderId,
  repository: ChangeRequestRepositoryTarget['repository'],
  options: SourceControlProviderOptions,
) {
  const provider: SourceControlProvider =
    id === 'github' ? createGithubProvider(repository, options) : createGitlabProvider(repository)
  return provider
}

/*
 * A Change request watch's reading, diffing and message writing load with the service they read
 * through, on first use; the Session Host's poller keeps only the due check and the persistence.
 * The watch of an issue rides along (`issue-watch-*.ts`).
 */
export { prepareWatchWake } from '../../../domain/change-request-watch/watch-message'
export { readWatchedChangeRequest } from '../../../domain/change-request-watch/watch-observation'
export { advanceWatch } from '../../../domain/change-request-watch/watch-progress'
export { prepareIssueWatchWake } from '../../../domain/change-request-watch/issue-watch-message'
export { readWatchedIssue } from '../../../domain/change-request-watch/issue-watch-observation'
export { advanceIssueWatch } from '../../../domain/change-request-watch/issue-watch-progress'
