import type { DecodingSchema } from '@shared/schema'
import type { SourceControlRepositoryIdentity } from '@shared/types/change-request'
import type {
  ChangeRequestFailure,
  ChangeRequestOutcome,
} from '@shared/types/change-request-driver'
import { createLogger } from '../../../logger'
import type { GithubApiClient } from '../github-api/github-api-client'
import { githubApiEndpoints } from '../github-api/github-api-endpoints'
import type { GithubApiAuth } from '../github-api/github-api-exchange'
import type { GithubJsonValue } from '../github-api/github-api-graphql'
import type { GithubRequestPriority } from '../github-api/github-api-rate-limit'
import type { GithubCompares } from './github-driver-compares'
import type { GithubRestRequest } from '../github-api/github-api-rest'
import {
  driverFailure,
  type GithubCredentialSource,
  type GithubCredentialUse,
  githubCredentialUse,
  githubChangeRequestFailure,
} from './github-driver-failure'
import type { PullRequestNodeIds } from './github-driver-node-ids'

/* What every driver call shares: the resolver's credential, the client calls bound to it, and
 * contract failures. The driver never looks a token up itself. */

const logger = createLogger('github-change-request-driver')

/** A Provider credential for one host, as the resolver hands it over. */
export interface GithubCredential {
  readonly ok: true
  readonly token: string
  readonly account: string | null
  readonly source: GithubCredentialSource
  /** The variable an environment token came from, such as `GH_TOKEN`; failures name it. */
  readonly environmentVariable?: string
  /** A read on gh's active account in place of the remembered one, which has no gh token. */
  readonly fellBackFrom?: string
}

/** Whether a credential is asked for a read or a write; a write never falls back to another account. */
export type GithubCredentialOperation = 'read' | 'write'

/**
 * The only way the driver gets a token. `repository` is null for host-wide reads. `operation` is
 * `write` for every call that changes something, including the reads it makes first to find ids,
 * since the credential decides which account writes (ADR 0048). The resolver answers a contract
 * failure (signed out, no account) when it has nothing to give.
 */
export type GithubCredentialFor = (input: {
  readonly host: string
  readonly repository: SourceControlRepositoryIdentity | null
  readonly operation: GithubCredentialOperation
  /**
   * For a read only: the gh account to read as, when the composition tries a read again as another
   * account gh holds (ADR 0048). The driver itself never sets it.
   */
  readonly account?: string
}) => Promise<GithubCredential | ChangeRequestFailure>

export interface GithubChangeRequestDriverOptions {
  readonly client: GithubApiClient
  readonly credentialFor: GithubCredentialFor
  /** The pull requests' node ids the driver has read, so a write skips reading its own. */
  readonly nodeIds?: PullRequestNodeIds
  /** The comparisons behind a diff at a commit, shared by its file list and its patches. */
  readonly compares?: GithubCompares
}

/**
 * The priority a person's read goes out with. A read whose target says `background` (a Change
 * request watch's poll) goes out as `background` instead, which the client holds back while the
 * quota is in its reserve. Writes are always `foreground`.
 */
export const GITHUB_DRIVER_READ_PRIORITY: GithubRequestPriority = 'foreground'

export interface GithubRestData<T> {
  readonly status: number
  readonly data: T
  /** The `link` header, for REST paging. */
  readonly link: string | null
}

export interface GithubRestText {
  readonly text: string
  readonly truncated: boolean
}

/** A hand-written GraphQL document, its variables and the schema of its `data`. */
export interface GithubGraphqlCall<T> {
  readonly name: string
  readonly query: string
  readonly variables: Readonly<Record<string, GithubJsonValue>>
  readonly schema: DecodingSchema<T>
}

/** The client bound to one credential, answering contract outcomes. */
export interface GithubSession {
  readonly host: string
  readonly credential: GithubCredentialUse
  /**
   * github.com or `*.ghe.com`. Enterprise Server may lack newer fields, and GraphQL refuses a
   * query that names an unknown field, so queries leave those fields out there.
   */
  readonly cloud: boolean
  readonly nodeIds?: PullRequestNodeIds
  /** A read: sent once more if the connection drops. */
  readonly query: <T>(input: GithubGraphqlCall<T>) => Promise<ChangeRequestOutcome<T>>
  /**
   * A mutation: never sent twice, and a failure that leaves its outcome unknown (a lost
   * connection, a timeout, a server error, an unreadable answer) says so. Select only what
   * identifies the result, and read anything more through the read path afterwards.
   */
  readonly mutate: <T>(input: GithubGraphqlCall<T>) => Promise<ChangeRequestOutcome<T>>
  readonly rest: <T>(
    request: GithubRestRequest & { readonly schema: DecodingSchema<T> },
  ) => Promise<ChangeRequestOutcome<GithubRestData<T>>>
  readonly restText: (
    request: GithubRestRequest & { readonly maxBytes?: number; readonly tail?: boolean },
  ) => Promise<ChangeRequestOutcome<GithubRestText>>
}

export interface GithubScope {
  readonly host: string
  readonly repository: SourceControlRepositoryIdentity | null
  /** A read that prepares a write: its credential is the one the write will use. */
  readonly preparesWrite?: boolean
  /** A read no person waits for: it yields the quota's reserve to a person's reads. */
  readonly background?: boolean
}

function success<T>(value: T) {
  const outcome: ChangeRequestOutcome<T> = { ok: true, value }
  return outcome
}

/** GitHub answered 304 to an ETag the driver never sends. */
function unreadable(host: string) {
  return driverFailure('unknown', `GitHub at ${host} sent no body to read.`)
}

const READ_METHODS: ReadonlySet<string> = new Set(['GET', 'HEAD'])

function createSession(
  client: GithubApiClient,
  auth: GithubApiAuth,
  credential: GithubCredentialUse,
  priority: GithubRequestPriority,
  nodeIds: PullRequestNodeIds | undefined,
) {
  const kind = githubApiEndpoints(auth.host)?.kind ?? 'enterprise-server'
  const graphql = async <T>(input: GithubGraphqlCall<T>, write: boolean) => {
    const result = await client.graphql(auth, {
      query: input.query,
      variables: input.variables,
      operationName: input.name,
      schema: input.schema,
      priority,
      repeatable: !write,
    })
    if (!result.ok) return githubChangeRequestFailure(result.failure, credential, write)
    // A top-level node withheld for SAML or a missing permission is not "not found".
    if (result.value.forbidden !== null) {
      return githubChangeRequestFailure(result.value.forbidden, credential, write)
    }
    return success(result.value.data)
  }
  const session: GithubSession = {
    host: auth.host,
    credential,
    cloud: kind !== 'enterprise-server',
    ...(nodeIds === undefined ? {} : { nodeIds }),
    query: (input) => graphql(input, false),
    mutate: (input) => graphql(input, true),
    rest: async (request) => {
      const result = await client.rest(auth, { ...request, priority })
      const write = !READ_METHODS.has(request.method ?? 'GET')
      if (!result.ok) return githubChangeRequestFailure(result.failure, credential, write)
      const reply = result.value
      if (reply.kind === 'not-modified') return unreadable(auth.host)
      return success({ status: reply.status, data: reply.data, link: reply.link })
    },
    restText: async (request) => {
      const result = await client.restText(auth, { ...request, priority })
      const write = !READ_METHODS.has(request.method ?? 'GET')
      if (!result.ok) return githubChangeRequestFailure(result.failure, credential, write)
      const reply = result.value
      if (reply.kind === 'not-modified') return unreadable(auth.host)
      return success({ text: reply.data, truncated: reply.truncated })
    },
  }
  return session
}

/**
 * Runs `run` with a session for `scope`'s credential and stamps the account on its answer, so
 * the interface can say "via @login". Anything thrown becomes an `unknown` failure.
 */
export async function withGithub<T>(
  options: GithubChangeRequestDriverOptions,
  scope: GithubScope,
  run: (session: GithubSession) => Promise<ChangeRequestOutcome<T>>,
  operation: GithubCredentialOperation = scope.preparesWrite === true ? 'write' : 'read',
) {
  try {
    if (scope.repository !== null) {
      const invalid = invalidRepositoryName(scope.repository)
      if (invalid !== null) return invalid
    }
    const credential = await options.credentialFor({
      host: scope.host,
      repository: scope.repository,
      operation,
    })
    if (!credential.ok) return credential
    const use = githubCredentialUse(scope.host, credential)
    const priority: GithubRequestPriority =
      operation === 'write'
        ? 'foreground'
        : scope.background === true
          ? 'background'
          : GITHUB_DRIVER_READ_PRIORITY
    const session = createSession(
      options.client,
      { host: scope.host, token: credential.token },
      use,
      priority,
      options.nodeIds,
    )
    const outcome = await run(session)
    if (!outcome.ok || credential.account === null) return outcome
    const stamped: ChangeRequestOutcome<T> = { ...outcome, account: credential.account }
    return stamped
  } catch (error) {
    logger.warn('GitHub change-request call threw', {
      host: scope.host,
      error: error instanceof Error ? error.name : typeof error,
    })
    return driverFailure('unknown', `The GitHub driver failed unexpectedly on ${scope.host}.`)
  }
}

/**
 * A write: always sent as a person's, with a credential asked for a write, which every call in
 * `run` uses, the reads that find ids included.
 */
export function withGithubWrite<T>(
  options: GithubChangeRequestDriverOptions,
  scope: GithubScope,
  run: (session: GithubSession) => Promise<ChangeRequestOutcome<T>>,
) {
  return withGithub(options, scope, run, 'write')
}

export function ok<T>(value: T) {
  return success(value)
}

/**
 * Why `value` cannot be one segment of a REST path, or null when it can. `encodeURIComponent`
 * leaves `.` and `..` alone and a URL collapses them, so a name like `..` would reach another
 * endpoint; an empty segment changes the path the same way.
 */
function invalidSegment(value: string) {
  return value === '' || value === '.' || value === '..'
}

/** A `rejected` failure for a caller-supplied name that cannot go into a request path. */
export function invalidName(what: string, value: string) {
  return driverFailure(
    'rejected',
    `${JSON.stringify(value)} is not a valid ${what} name, so OpenWaggle did not send the request.`,
  )
}

/** The failure for a name that cannot be one path segment, or null when it can. */
export function invalidSegmentName(what: string, value: string) {
  return invalidSegment(value) ? invalidName(what, value) : null
}

/** The failure for a `/`-separated file path with an empty, `.` or `..` part, or null. */
export function invalidFilePath(path: string) {
  return path.split('/').some(invalidSegment) ? invalidName('file', path) : null
}

/** The failure for an owner or repository name that cannot be a path segment, or null. */
export function invalidRepositoryName(repository: SourceControlRepositoryIdentity) {
  return (
    invalidSegmentName('repository owner', repository.owner) ??
    invalidSegmentName('repository', repository.repository)
  )
}

/** `/repos/{owner}/{repo}` with each part escaped. `withGithub` refuses a `.` or `..` part first. */
export function repoPath(repository: SourceControlRepositoryIdentity) {
  return `/repos/${encodeURIComponent(repository.owner)}/${encodeURIComponent(repository.repository)}`
}

/** GraphQL variables naming a repository. */
export function repoVariables(repository: SourceControlRepositoryIdentity) {
  return { owner: repository.owner, name: repository.repository }
}
