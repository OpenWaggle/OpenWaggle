import { githubApiEndpoints } from './github-api-endpoints'
import { createGithubEtagCache } from './github-api-etag-cache'
import type { GithubApiAuth, GithubExchangeDependencies } from './github-api-exchange'
import { type GithubGraphqlRequest, runGithubGraphql } from './github-api-graphql'
import type { GithubApiFetch } from './github-api-http'
import { fetchGithubMedia, type GithubMediaRequest } from './github-api-media'
import {
  createGithubRateLimitBudget,
  type GithubRateLimitResource,
  githubTokenFingerprint,
} from './github-api-rate-limit'
import {
  type GithubRestJsonRequest,
  type GithubRestTextRequest,
  runGithubRestJson,
  runGithubRestText,
} from './github-api-rest'
import { createGithubHostSlots } from './github-api-slots'

export interface GithubApiClientOptions {
  /**
   * How requests go out. The Session Host passes Node's global `fetch`: the client runs on plain
   * Node, where Electron's `net` does not exist, and imports nothing from Electron.
   */
  readonly fetch: GithubApiFetch
  /**
   * Called after GitHub answers 401 to `token`, so the caller can drop a cached credential. Its
   * failures are logged and never reach the request.
   */
  readonly onUnauthorized?: (host: string, token: string) => void | Promise<void>
  /** Epoch milliseconds; tests pass a fake clock. */
  readonly now?: () => number
  /** Per request, headers and body together. Defaults to 30 seconds. */
  readonly timeoutMs?: number
  /** Requests in flight to one host at once. Defaults to 6. */
  readonly maxConcurrentPerHost?: number
  /** Share of a quota a background read leaves for a person. Defaults to 0.1. */
  readonly reserveRatio?: number
  readonly etagCache?: { readonly maxEntries?: number; readonly maxBytes?: number }
  readonly userAgent?: string
}

const DEFAULT_TIMEOUT_MS = 30_000
const DEFAULT_USER_AGENT = 'OpenWaggle'

/**
 * A client for GitHub's GraphQL and REST APIs on github.com, `*.ghe.com` and GitHub Enterprise
 * Server. Every call takes the host and the token to use, returns typed data or a typed
 * failure, and never throws. One client keeps the rate-limit budget, the ETag cache and the
 * per-host concurrency cap for every token it is given.
 */
export function createGithubApiClient(options: GithubApiClientOptions) {
  const now = options.now ?? Date.now
  const dependencies: GithubExchangeDependencies = {
    fetch: options.fetch,
    now,
    timeoutMs: options.timeoutMs ?? DEFAULT_TIMEOUT_MS,
    userAgent: options.userAgent ?? DEFAULT_USER_AGENT,
    budget: createGithubRateLimitBudget({
      now,
      ...(options.reserveRatio === undefined ? {} : { reserveRatio: options.reserveRatio }),
    }),
    slots: createGithubHostSlots(options.maxConcurrentPerHost),
    etags: createGithubEtagCache(options.etagCache),
    ...(options.onUnauthorized === undefined ? {} : { onUnauthorized: options.onUnauthorized }),
  }

  return {
    /**
     * Runs a hand-written GraphQL query or mutation and decodes its `data`. It is sent once more
     * after a dropped connection only when `request.repeatable` says it reads.
     */
    graphql: <T>(auth: GithubApiAuth, request: GithubGraphqlRequest<T>) =>
      runGithubGraphql(dependencies, auth, request),
    /** A REST call with a JSON body, decoded with `request.schema`. GETs revalidate by ETag. */
    rest: <T>(auth: GithubApiAuth, request: GithubRestJsonRequest<T>) =>
      runGithubRestJson(dependencies, auth, request),
    /** A REST call with a text body, such as a check log, capped from its start or its end. */
    restText: (auth: GithubApiAuth, request: GithubRestTextRequest) =>
      runGithubRestText(dependencies, auth, request),
    /** An image a description or comment shows, sent with no credential (ADR 0108). */
    media: (request: GithubMediaRequest) => fetchGithubMedia(options.fetch, request),
    /**
     * Whether a poll should read now with this token: false during a secondary-limit pause or
     * while a quota (`resource`, or every one seen) is in its reserve. A person's click is still
     * sent until the quota reaches zero.
     */
    admitsBackgroundRead: (auth: GithubApiAuth, resource?: GithubRateLimitResource) => {
      const endpoints = githubApiEndpoints(auth.host)
      if (endpoints === null) return false
      return dependencies.budget.admitsBackgroundRead(
        endpoints.host,
        githubTokenFingerprint(auth.token),
        resource,
      )
    },
  }
}

export type GithubApiClient = ReturnType<typeof createGithubApiClient>
