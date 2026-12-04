import { isMatching, P } from '@diegogbrisa/ts-match'
import type { AgentToolResult } from '@earendil-works/pi-coding-agent'
import { webSearchService } from '@shared/types/web-search'
import type { WebSearchRuntime } from './web-search-runtime'

/**
 * When every service a query could use reached its limit, the fork's error says to edit
 * `web-search.json`. The agent is sent to the Browser preview instead (ADR 0076: a limit never
 * ends the answer), and the user is told once per Run, pointing to Settings > Web search.
 */

type LimitRuntime = Pick<WebSearchRuntime, 'keyless' | 'browserPreview' | 'serviceNames'>

const queryPattern = {
  query: P.string,
  providers: P.array(P.string),
  limitReached: P.optional(P.array(P.string)),
}
const detailsPattern = {
  successfulQueries: P.optional(P.number),
  queryProviders: P.array(queryPattern),
}

const SETTINGS = 'Settings > Web search'

/** A service at its limit never answers, so the query was answered by any other it names. */
function answered(providers: readonly string[], limitReached: readonly string[] = []) {
  const atLimit = new Set(limitReached)
  return providers.some((provider) => !atLimit.has(provider))
}

function listed(names: readonly string[]) {
  const last = names.at(-1) ?? ''
  return names.length > 1 ? `${names.slice(0, -1).join(', ')} and ${last}` : last
}

function searchUrl(query: string) {
  return `https://duckduckgo.com/?q=${encodeURIComponent(query)}`
}

interface LimitedService {
  readonly name: string
  readonly free: boolean
}

function limitSentence(services: readonly LimitedService[]) {
  const reached = services.map(
    ({ name, free }) => `${name} reached its ${free ? 'free ' : ''}limit`,
  )
  return `${listed(reached)}, and no other search service is left to try.`
}

function remedy(services: readonly LimitedService[]) {
  return services.some(({ free }) => free)
    ? `adding a key or another service in ${SETTINGS} avoids this`
    : `adding another service in ${SETTINGS} avoids this`
}

function advice(input: {
  readonly services: readonly LimitedService[]
  readonly queries: readonly string[]
  readonly browserPreview: boolean
  readonly toldUser: boolean
}) {
  const reason = limitSentence(input.services)
  const reached = listed(input.services.map(({ name }) => name))
  if (!input.browserPreview) {
    return [
      `${reason} The browser preview is off, so you cannot search another way.`,
      `Tell the user that ${reached} reached ${input.services.length > 1 ? 'their' : 'its'} limit, and that ${remedy(input.services)}.`,
    ].join('\n')
  }
  return [
    reason,
    'Search in the browser preview instead: load its preview_* tools with tool_search, open each address below, and read the results on the page.',
    ...input.queries.map((query) => `- ${searchUrl(query)}`),
    input.toldUser
      ? 'You have already told the user why you search in the browser; do not say it again.'
      : `Tell the user once, in your answer, that you searched in the browser because ${reached} reached its limit, and that ${remedy(input.services)}.`,
  ].join('\n')
}

/**
 * Wraps `web_search` results for one Run. `runtime` is read at each call, so the advice follows
 * the settings the Run started with.
 */
export function createSearchLimitFallback(runtime: () => LimitRuntime) {
  let toldUser = false
  return (result: AgentToolResult<unknown>) => {
    const { details } = result
    if (!isMatching(detailsPattern, details)) return result
    const { keyless, browserPreview, serviceNames } = runtime()
    const nameOf = (id: string) => serviceNames[id] ?? webSearchService(id)?.name ?? id
    const queries = details.queryProviders
    // The search line names each service as it was called then, your own services included.
    const named = {
      ...details,
      serviceNames: Object.fromEntries(
        [
          ...new Set(
            queries.flatMap((query) => [...query.providers, ...(query.limitReached ?? [])]),
          ),
        ].map((id) => [id, nameOf(id)]),
      ),
    }
    const ids = [...new Set(queries.flatMap((query) => query.limitReached ?? []))]
    if (ids.length === 0) return { ...result, details: named }
    const services = ids.map((id) => ({ service: id, name: nameOf(id), free: keyless.has(id) }))
    const unanswered = queries.filter(
      (query) =>
        (query.limitReached?.length ?? 0) > 0 && !answered(query.providers, query.limitReached),
    )
    // Another service answered every query: the search line names the one at its limit.
    if (unanswered.length === 0) return { ...result, details: { ...named, limitReached: services } }
    const stopped = services.filter(({ service }) =>
      unanswered.some((query) => query.limitReached?.includes(service)),
    )
    const text = advice({
      services: stopped,
      queries: unanswered.map((query) => query.query),
      browserPreview,
      toldUser,
    })
    toldUser ||= browserPreview
    const nothingFound = details.successfulQueries === 0
    const { isError: _isError, ...rest } = result
    const advised: AgentToolResult<unknown> = {
      ...rest,
      // The search failed only for lack of a service: the agent carries on in the browser.
      content: nothingFound
        ? [{ type: 'text', text }]
        : [...result.content, { type: 'text', text: `---\n${text}` }],
      details: { ...named, limitReached: services },
    }
    return advised
  }
}
