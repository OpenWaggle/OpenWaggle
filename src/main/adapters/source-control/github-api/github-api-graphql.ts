import { type DecodingSchema, decodeUnknownResult, getParseIssuePaths } from '@shared/schema'
import type { JsonValue } from '@shared/types/json'
import * as Result from 'effect/Result'
import {
  boundedGithubMessages,
  type GithubApiFailure,
  type GithubApiResult,
  githubApiFailed,
  githubApiSuccess,
  invalidResponseFailure,
  notFoundFailure,
  rejectedFailure,
} from './github-api-failure'
import {
  exchange,
  type GithubApiAuth,
  type GithubExchange,
  type GithubExchangeDependencies,
  type GithubRequestOptions,
  requestOptions,
  settleFailure,
} from './github-api-exchange'
import {
  forbiddenFailureFrom,
  type GithubGraphqlError,
  graphqlErrors,
  httpStatusFailure,
  isForbiddenGraphqlError,
  parseJsonBody,
  rateLimitFailure,
} from './github-api-response'

/** A JSON value: what GraphQL variables and REST bodies are made of. */
export type GithubJsonValue = JsonValue

export interface GithubGraphqlRequest<T> extends GithubRequestOptions {
  /** A hand-written query or mutation. */
  readonly query: string
  readonly variables?: Readonly<Record<string, JsonValue>>
  readonly operationName?: string
  /** Decodes `data`; give nullable fields where GitHub may withhold a node. */
  readonly schema: DecodingSchema<T>
  /**
   * The caller says the document only reads, so it may be sent once more when the connection
   * drops. Defaults to false: a request is never sent twice unless its caller opts in, and a
   * document that holds a mutation anywhere is never repeated, whatever this says.
   */
  readonly repeatable?: boolean
}

export interface GithubGraphqlReply<T> {
  readonly data: T
  /**
   * Errors GitHub sent beside usable data, such as a node withheld as `NOT_FOUND` or `FORBIDDEN`
   * (an organization's SAML enforcement does this). Messages are redacted.
   */
  readonly partialErrors: readonly GithubGraphqlError[]
  /**
   * A top-level field GitHub answered null with a `FORBIDDEN` or SAML error, as the `forbidden`
   * failure a refused request reports (with the sign-on page from `x-github-sso`). A caller that
   * needs that field answers this failure rather than "not found".
   */
  readonly forbidden: GithubApiFailure | null
}

const GRAPHQL_MAX_BYTES = 16 * 1024 * 1024
const MAX_ISSUE_PATHS = 3
/** `mutation` anywhere: a fragment first, several operations or a comment do not hide it. */
const MUTATION = /\bmutation\b/u

function isObject(value: unknown): value is object {
  return typeof value === 'object' && value !== null
}

/** Whether a request may be sent once more: only when its caller says so and it holds no mutation. */
export function isRepeatableGraphql(
  request: Pick<GithubGraphqlRequest<unknown>, 'query' | 'repeatable'>,
) {
  return request.repeatable === true && !MUTATION.test(request.query)
}

/** Whether `data` holds null at `path`, a top-level field, or at any top-level field for no path. */
function nullAtRoot(data: unknown, path: readonly (string | number)[]) {
  if (!isObject(data)) return false
  if (path.length === 0) return Object.values(data).some((value) => value === null)
  const [field] = path
  return path.length === 1 && typeof field === 'string' && Reflect.get(data, field) === null
}

/** The forbidden failure for top-level fields GitHub withheld, or null when it withheld none. */
function withheldFailure(
  exchanged: GithubExchange,
  data: unknown,
  errors: readonly GithubGraphqlError[],
) {
  const withheld = errors.filter(
    (error) => isForbiddenGraphqlError(error) && nullAtRoot(data, error.path),
  )
  if (withheld.length === 0) return null
  return forbiddenFailureFrom(
    exchanged.context,
    exchanged.answer.headers,
    withheld.map((error) => error.message),
  )
}

/** The quota GitHub reports when a query selects `rateLimit { limit remaining resetAt }`. */
function observeRateLimitField(
  dependencies: GithubExchangeDependencies,
  exchanged: GithubExchange,
  data: unknown,
) {
  const field: unknown = isObject(data) ? Reflect.get(data, 'rateLimit') : null
  if (!isObject(field)) return
  const limit: unknown = Reflect.get(field, 'limit')
  const remaining: unknown = Reflect.get(field, 'remaining')
  const resetAt: unknown = Reflect.get(field, 'resetAt')
  if (typeof limit !== 'number' || typeof remaining !== 'number' || typeof resetAt !== 'string') {
    return
  }
  const reset = Date.parse(resetAt)
  if (!Number.isFinite(reset) || limit <= 0) return
  dependencies.budget.observe(exchanged.endpoints.host, exchanged.fingerprint, {
    resource: 'graphql',
    limit,
    remaining,
    resetAt: reset,
  })
}

/** What the first error of a refused query means. */
function graphqlFailure(exchanged: GithubExchange, errors: readonly GithubGraphqlError[]) {
  const { context, answer } = exchanged
  const messages = errors.map((error) => error.message)
  const types = errors.map((error) => error.type)
  const limited = rateLimitFailure(context, answer, messages, types)
  if (limited !== null) return limited
  const bounded = boundedGithubMessages(messages, context.token)
  const first = types[0] ?? null
  const ssoRequired = answer.headers.get('x-github-sso')?.startsWith('required') === true
  if (first === 'FORBIDDEN' || ssoRequired) {
    return forbiddenFailureFrom(context, answer.headers, messages)
  }
  if (first === 'NOT_FOUND') return notFoundFailure(context.host, bounded)
  return rejectedFailure(context.host, answer.status, bounded)
}

function redactedErrors(exchanged: GithubExchange, errors: readonly GithubGraphqlError[]) {
  return errors.map((error) => ({
    ...error,
    message: boundedGithubMessages([error.message], exchanged.context.token)[0] ?? '',
  }))
}

/**
 * The data of a GraphQL answer, decoded, or the failure it reports. A rate limit always fails;
 * other errors fail only when the data no longer decodes without the parts GitHub withheld.
 */
function readGraphqlAnswer<T>(
  dependencies: GithubExchangeDependencies,
  exchanged: GithubExchange,
  schema: DecodingSchema<T>,
) {
  type Reply = GithubApiResult<GithubGraphqlReply<T>>
  const { answer, context } = exchanged
  const invalid = (detail: string) => githubApiFailed(invalidResponseFailure(context.host, detail))
  if (answer.truncated) return invalid('the answer is larger than 16 MiB.')
  const parsed = parseJsonBody(answer.body)
  if (!parsed.ok || !isObject(parsed.value)) return invalid('the answer is not JSON.')
  const errors = graphqlErrors(parsed.value)
  const data: unknown = Reflect.get(parsed.value, 'data')
  observeRateLimitField(dependencies, exchanged, data)
  const messages = errors.map((error) => error.message)
  const types = errors.map((error) => error.type)
  const limited = errors.length > 0 ? rateLimitFailure(context, answer, messages, types) : null
  if (limited !== null) return githubApiFailed(limited)
  const decoded = data === null || data === undefined ? null : decodeUnknownResult(schema, data)
  if (decoded !== null && Result.isSuccess(decoded)) {
    const reply: Reply = githubApiSuccess({
      data: decoded.success,
      partialErrors: redactedErrors(exchanged, errors),
      forbidden: withheldFailure(exchanged, data, errors),
    })
    return reply
  }
  if (errors.length > 0) return githubApiFailed(graphqlFailure(exchanged, errors))
  if (decoded === null) return invalid('it has no data.')
  const paths = getParseIssuePaths(decoded.failure) ?? []
  return invalid(
    `its data does not match the query (${paths.slice(0, MAX_ISSUE_PATHS).join(', ')}).`,
  )
}

/**
 * Runs a GraphQL query or mutation. HTTP 200 with `errors` becomes a typed failure, unless the
 * data still decodes, in which case the errors come back beside it as `partialErrors`.
 */
export async function runGithubGraphql<T>(
  dependencies: GithubExchangeDependencies,
  auth: GithubApiAuth,
  request: GithubGraphqlRequest<T>,
) {
  const operation = `graphql ${request.operationName ?? 'query'}`
  const exchanged = await exchange(dependencies, auth, {
    operation,
    method: 'POST',
    url: (endpoints) => endpoints.graphqlUrl,
    headers: { accept: 'application/json', 'content-type': 'application/json' },
    body: JSON.stringify({
      query: request.query,
      ...(request.variables === undefined ? {} : { variables: request.variables }),
      ...(request.operationName === undefined ? {} : { operationName: request.operationName }),
    }),
    resource: 'graphql',
    idempotent: isRepeatableGraphql(request),
    maxBytes: GRAPHQL_MAX_BYTES,
    tail: false,
    ...requestOptions(request),
  })
  if (!exchanged.ok) return exchanged
  const { answer, context, fingerprint } = exchanged.value
  const statusFailure = httpStatusFailure(context, answer)
  const read =
    statusFailure === null
      ? readGraphqlAnswer(dependencies, exchanged.value, request.schema)
      : githubApiFailed(statusFailure)
  if (read.ok) return read
  return settleFailure(dependencies, { auth, fingerprint, operation }, read.failure)
}
