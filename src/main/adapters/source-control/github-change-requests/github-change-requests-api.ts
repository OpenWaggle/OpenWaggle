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
import { createGithubApiClient, type GithubApiClient } from '../github-api/github-api-client'
import type { GithubApiFetch } from '../github-api/github-api-http'
import { createGithubChangeRequestDriver } from '../github-driver/github-change-request-driver'
import type { GithubCredentialFor } from '../github-driver/github-driver-context'
import {
  githubChangeRequestFailure,
  githubCredentialUse,
  repositoryNotVisible,
} from '../github-driver/github-driver-failure'
import { createAccountRetryingDriver, type GithubAccountReadOptions } from './github-account-reads'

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

/** How many requests of one head branch are read to find the open one or the latest. */
const BRANCH_CANDIDATES = 20

const BranchReply = Schema.Struct({
  repository: Schema.NullOr(
    Schema.Struct({
      pullRequests: Schema.Struct({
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
  const reply = await client.graphql(
    { host: repository.host, token: credential.token },
    {
      operationName: 'BranchPullRequests',
      query: `query BranchPullRequests($owner: String!, $name: String!, $ref: String!) {
        repository(owner: $owner, name: $name) {
          pullRequests(headRefName: $ref, states: [OPEN, CLOSED, MERGED], first: ${BRANCH_CANDIDATES}, orderBy: { field: CREATED_AT, direction: DESC }) {
            nodes { number state headRepositoryOwner { login } }
          }
        }
      }`,
      variables: { owner: repository.owner, name: repository.repository, ref },
      schema: BranchReply,
      repeatable: true,
    },
  )
  const use = githubCredentialUse(repository.host, credential)
  if (!reply.ok) return githubChangeRequestFailure(reply.failure, use, false)
  // A repository withheld for SAML or a missing permission is not "no pull request".
  if (reply.value.forbidden !== null) {
    return githubChangeRequestFailure(reply.value.forbidden, use, false)
  }
  // GitHub answers a repository the account cannot see as null: not "no pull request" either, and
  // the answer that lets a gh sign-in try its other accounts (ADR 0048).
  if (reply.value.data.repository === null) return repositoryNotVisible(use, repository)
  const owner = repository.owner.toLowerCase()
  const own = reply.value.data.repository.pullRequests.nodes.flatMap((node) =>
    node !== null && node.headRepositoryOwner?.login.toLowerCase() === owner ? [node] : [],
  )
  const chosen = own.find((node) => node.state === 'OPEN') ?? own[0]
  if (chosen === undefined) {
    return failure('no-change-request', `No pull request comes from the branch ${ref}.`)
  }
  const found: ChangeRequestOutcome<number> = { ok: true, value: chosen.number }
  return found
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
  const driverFor = (credentialFor: GithubCredentialFor, over: GithubApiClient) => {
    const base = createGithubChangeRequestDriver({ client: over, credentialFor })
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
  return {
    driver,
    tokenLogin: (host: string, token: string) => tokenLogin(client, host, token),
  }
}

export type GithubChangeRequests = ReturnType<typeof createGithubChangeRequests>

/*
 * The change-request service and the CLI driver live in this module too, so neither is part of the
 * main bundle that every process reads at startup (github-change-requests-module.ts).
 */
export { createChangeRequestService } from '../../../services/source-control/change-request-service'
export { createLegacyCliChangeRequestDriver } from '../legacy-cli-change-request-driver'
