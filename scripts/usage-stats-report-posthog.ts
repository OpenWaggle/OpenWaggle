/**
 * Read-only PostHog access for the usage statistics report (./usage-stats-report.ts). It runs
 * HogQL through PostHog's query API with a personal API key that has the Query Read permission,
 * in the EU region, where the statistics live (ADR 0045). It never writes to PostHog.
 */
import { isMatching, P } from '@diegogbrisa/ts-match'
import { configured } from './usage-stats-snapshot-endpoint'

/** PostHog's EU app host, which serves the query API of the EU project. */
export const POSTHOG_EU_APP_HOST = 'https://eu.posthog.com'
const REQUEST_TIMEOUT_MS = 60_000
const ERROR_PREVIEW_LENGTH = 500
const PROJECT_ID = /^\d+$/u

export type ReportFetch = (url: string, init: RequestInit) => Promise<Response>

export interface ReportEnvironment {
  readonly POSTHOG_PERSONAL_API_KEY?: string
  readonly POSTHOG_PROJECT_ID?: string
}

export type QueryCell = string | number | boolean | null
export type QueryRow = readonly QueryCell[]

const isQueryAnswer = isMatching({
  results: P.array(P.array(P.union(P.string, P.number, P.boolean, null))),
})

export interface PostHogQueries {
  /** Runs one HogQL query and returns its rows. Throws on any refusal. */
  readonly query: (name: string, hogql: string) => Promise<readonly QueryRow[]>
}

/**
 * A query client, or why one cannot be made: both settings are required, and the project ID is
 * the number in the project's URL.
 */
export function postHogQueries(env: ReportEnvironment, fetcher: ReportFetch) {
  const key = configured(env.POSTHOG_PERSONAL_API_KEY)
  const project = configured(env.POSTHOG_PROJECT_ID)
  if (key === undefined || project === undefined) {
    return { missing: 'Set POSTHOG_PERSONAL_API_KEY and POSTHOG_PROJECT_ID.' } as const
  }
  if (!PROJECT_ID.test(project)) {
    return { missing: 'POSTHOG_PROJECT_ID must be the number in the project URL.' } as const
  }
  const url = `${POSTHOG_EU_APP_HOST}/api/projects/${project}/query/`
  const queries: PostHogQueries = {
    query: async (name, hogql) => {
      const response = await fetcher(url, {
        method: 'POST',
        headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ query: { kind: 'HogQLQuery', query: hogql }, name }),
        signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
      })
      const text = await response.text()
      if (!response.ok) {
        const preview = text.slice(0, ERROR_PREVIEW_LENGTH)
        throw new Error(`PostHog answered ${String(response.status)} to ${name}: ${preview}`)
      }
      const body: unknown = JSON.parse(text)
      if (!isQueryAnswer(body)) throw new Error(`PostHog answered ${name} in an unexpected shape.`)
      return body.results
    },
  }
  return { queries } as const
}
