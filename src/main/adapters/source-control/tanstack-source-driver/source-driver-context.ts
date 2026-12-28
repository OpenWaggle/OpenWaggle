import { type DecodingSchema, decodeUnknownResult, Schema } from '@shared/schema'
import type { SourceControlRepositoryIdentity } from '@shared/types/change-request'
import type {
  ChangeRequestFailure,
  ChangeRequestOutcome,
} from '@shared/types/change-request-driver'
import * as Result from 'effect/Result'
import { createLogger } from '../../../logger'
import { sha256 } from '../../platform/hashing'
import type { GithubApiFetch } from '../github-api/github-api-http'
import { parseJsonBody } from '../github-api/github-api-response'
import { invalidRepositoryName } from '../change-request-driver-support'
import { driverFailure } from '../change-request-driver-support'
import { type SourceApiClient, type SourceRequest } from './source-api-client'
import { type SourceApiFailure, unreadableFailure } from './source-api-failure'
import { NO_PULL_MEMORY, type PullMemory, type PullMemoryStore } from './source-driver-pull-memory'
import {
  type SourceCredentialSource,
  type SourceCredentialUse,
  sourceChangeRequestFailure,
} from './source-driver-failure'

/* What every driver call shares: the resolver's credential, the client bound to it, and
 * contract failures. The driver never looks a token up itself. */

const logger = createLogger('tanstack-source-change-request-driver')

/** A Provider credential for one host, as the resolver hands it over. */
export interface SourceCredential {
  readonly ok: true
  readonly token: string
  readonly account: string | null
  readonly source: SourceCredentialSource
  /** `SRC_TOKEN` for an environment token; failures name it. */
  readonly environmentVariable?: 'SRC_TOKEN'
  /** For a read on the src CLI's active account: the remembered account it stood in for. */
  readonly fellBackFrom?: string
}

/** Whether a credential is asked for a read or a write; a write is never retried as another account. */
export type SourceCredentialOperation = 'read' | 'write'

/**
 * The only way the driver gets a token. `repository` is null for host-wide reads. A failure
 * already carries its sentence and attention; the driver passes it on as it is.
 */
export type SourceCredentialFor = (input: {
  readonly host: string
  readonly repository: SourceControlRepositoryIdentity | null
  readonly operation: SourceCredentialOperation
}) => Promise<SourceCredential | ChangeRequestFailure>

export interface TanstackSourceDriverOptions {
  /** The Host's `fetch`. */
  readonly fetch: GithubApiFetch
  readonly credentialFor: SourceCredentialFor
  /** Called on a 401, so the resolver drops the refused token. The call is not retried. */
  readonly onUnauthorized: (host: string, token: string) => void
  /** Epoch milliseconds; tests pass a fake clock. */
  readonly now?: () => number
  readonly timeoutMs?: number
}

export interface SourceText {
  readonly text: string
  readonly truncated: boolean
  readonly headers: Headers
}

export interface SourceCall extends SourceRequest {
  /** A refusal this call reads its own way, such as a 409 that means the head moved. */
  readonly refusal?: (failure: SourceApiFailure) => ChangeRequestFailure | null
}

/** The client bound to one credential, answering contract outcomes. */
export interface SourceSession {
  readonly host: string
  readonly credential: SourceCredentialUse
  /** A call with a JSON answer, decoded with `schema`. */
  readonly json: <T>(
    request: SourceCall & { readonly schema: DecodingSchema<T> },
  ) => Promise<ChangeRequestOutcome<T>>
  /** A call with a `text/plain` answer, such as a job log. Any other type is unreadable. */
  readonly text: (request: SourceCall) => Promise<ChangeRequestOutcome<SourceText>>
  /** The driver's memory of which requests screening holds (`source-driver-pull-memory.ts`). */
  readonly pulls: PullMemory
}

export interface SourceScope {
  readonly host: string
  readonly repository: SourceControlRepositoryIdentity | null
  readonly operation: SourceCredentialOperation
  /** The driver's memory of held requests; a call with none remembers nothing. */
  readonly pulls?: PullMemoryStore
}

/** Who a credential reads as, for the pull memory: its account, else a digest of its token. */
function accountKey(credential: SourceCredential) {
  if (credential.account !== null) return `account:${credential.account.toLowerCase()}`
  return `token:${sha256(credential.token, 'hex')}`
}

export function ok<T>(value: T) {
  const outcome: ChangeRequestOutcome<T> = { ok: true, value }
  return outcome
}

function createSession(
  client: SourceApiClient,
  credential: SourceCredential,
  host: string,
  pulls: PullMemory,
) {
  const use: SourceCredentialUse = {
    host,
    source: credential.source,
    account: credential.account,
    ...(credential.environmentVariable === undefined
      ? {}
      : { environmentVariable: credential.environmentVariable }),
    ...(credential.fellBackFrom === undefined ? {} : { fellBackFrom: credential.fellBackFrom }),
  }
  const auth = { host, token: credential.token }
  const send = async (request: SourceCall) => {
    const write = (request.method ?? 'GET') !== 'GET'
    const result = await client.send(auth, request)
    if (result.ok) return { ok: true, answer: result.answer, write } as const
    const own = request.refusal?.(result.failure) ?? null
    return {
      ok: false,
      failure: own ?? sourceChangeRequestFailure(result.failure, use, write),
    } as const
  }
  const session: SourceSession = {
    host,
    credential: use,
    pulls,
    json: async (request) => {
      const sent = await send(request)
      if (!sent.ok) return sent.failure
      const parsed = parseJsonBody(sent.answer.body === '' ? 'null' : sent.answer.body)
      const decoded = parsed.ok ? decodeUnknownResult(request.schema, parsed.value) : null
      if (sent.answer.truncated || decoded === null || !Result.isSuccess(decoded)) {
        const unreadable = unreadableFailure(host, sent.answer.status)
        return sourceChangeRequestFailure(unreadable, use, sent.write)
      }
      return ok(decoded.success)
    },
    text: async (request) => {
      const sent = await send(request)
      if (!sent.ok) return sent.failure
      const { body, truncated, headers, status } = sent.answer
      // A proxy's or a sign-in page's HTML, or a JSON error, is no log.
      const type = headers.get('content-type')?.split(';')[0]?.trim().toLowerCase()
      if (type !== 'text/plain') {
        return sourceChangeRequestFailure(unreadableFailure(host, status), use, sent.write)
      }
      return ok<SourceText>({ text: body, truncated, headers })
    },
  }
  return session
}

/**
 * Runs `run` with a session for `scope`'s credential and stamps the account on its answer, so
 * the interface can say "via @login". Anything thrown becomes an `unknown` failure.
 */
export async function withSource<T>(
  options: TanstackSourceDriverOptions,
  client: SourceApiClient,
  scope: SourceScope,
  run: (session: SourceSession) => Promise<ChangeRequestOutcome<T>>,
) {
  try {
    if (scope.repository !== null) {
      const invalid = invalidRepositoryName(scope.repository)
      if (invalid !== null) return invalid
    }
    const credential = await options.credentialFor({
      host: scope.host,
      repository: scope.repository,
      operation: scope.operation,
    })
    if (!credential.ok) return credential
    const pulls =
      scope.pulls?.as(accountKey(credential), scope.operation === 'write') ?? NO_PULL_MEMORY
    const session = createSession(client, credential, scope.host, pulls)
    const outcome = await run(session)
    if (!outcome.ok || credential.account === null) return outcome
    const stamped: ChangeRequestOutcome<T> = { ...outcome, account: credential.account }
    return stamped
  } catch (error) {
    logger.warn('TanStack Source change-request call threw', {
      host: scope.host,
      error: error instanceof Error ? error.name : typeof error,
    })
    return driverFailure(
      'unknown',
      `The TanStack Source driver failed unexpectedly on ${scope.host}.`,
    )
  }
}

/** `/repos/{owner}/{repo}` with each part escaped. `withSource` refuses a `.` or `..` part first. */
export function repoPath(repository: SourceControlRepositoryIdentity) {
  return `/repos/${encodeURIComponent(repository.owner)}/${encodeURIComponent(repository.repository)}`
}

/** A paged list: `{ items, next }`, where `next` goes back as `?cursor=`. */
export function pagedSchema<S extends Schema.Top>(item: S) {
  return Schema.Struct({ items: Schema.Array(item), next: Schema.NullOr(Schema.String) })
}

export interface PagedRead<T> {
  readonly items: readonly T[]
  /** Source's cursor of the page after the last one read, or null when none is left. */
  readonly next: string | null
}

/**
 * Up to `maxPages` pages of a list, from `cursor`.
 * `itemsOf` picks a page's items; its `next` goes back as `?cursor=`.
 */
export async function readPages<P extends { readonly next: string | null }, T>(
  session: SourceSession,
  request: SourceCall & { readonly schema: DecodingSchema<P> },
  input: {
    readonly cursor: string | null
    readonly maxPages: number
    readonly itemsOf: (page: P) => readonly T[]
  },
) {
  const items: T[] = []
  let cursor = input.cursor
  for (let page = 0; page < input.maxPages; page++) {
    const reply = await session.json({
      ...request,
      query: { ...request.query, ...(cursor === null ? {} : { cursor }) },
    })
    if (!reply.ok) return reply
    const read = input.itemsOf(reply.value)
    items.push(...read)
    cursor = read.length === 0 ? null : reply.value.next
    if (cursor === null) break
  }
  return ok<PagedRead<T>>({ items, next: cursor })
}

/** The page a list cursor of this driver names: 0 for none, null for one it did not give out. */
export function pageNumberOf(cursor: string | null) {
  if (cursor === null) return 0
  const page = Number(cursor)
  return Number.isSafeInteger(page) && page >= 1 ? page : null
}
