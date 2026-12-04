import { isMatching, P } from '@diegogbrisa/ts-match'
import type { JsonObject } from '@shared/types/json'
import { arrayLength, label, plural, stringArg, type ToolLabel } from './tool-label-parts'

/**
 * Labels for the tools of OpenWaggle's web search fork (`@openwaggle/web-access`). A search names
 * the services that answered it, which only its result knows: the fork's `details.queryProviders`
 * lists each query's, with the ones it found at their limit. OpenWaggle adds `serviceNames` (the
 * name of every service the result lists) and `limitReached` (each service at its limit, and
 * whether that was its free limit) to the details (`web-search-limit.ts` in the main process).
 */

/**
 * Names for a result recorded before results named their services, when Exa and OpenAI were the
 * only ones; the service catalog stays out of the chat surface's chunks.
 */
const RECORDED_SERVICE_NAMES: ReadonlyMap<string, string> = new Map([
  ['exa', 'Exa'],
  ['openai', 'OpenAI'],
])

const queriesPattern = {
  queryProviders: P.array({
    providers: P.array(P.string),
    limitReached: P.optional(P.array(P.string)),
  }),
  serviceNames: P.optional(P.record(P.string, P.string)),
}

const limitPattern = { limitReached: P.array({ name: P.string, free: P.boolean }) }

/** The names of the services that answered: a service at its limit never answers. */
function answeringServices(details: unknown) {
  if (!isMatching(queriesPattern, details)) return []
  const ids = new Set(
    details.queryProviders.flatMap((query) =>
      query.providers.filter((id) => !query.limitReached?.includes(id)),
    ),
  )
  return [...ids].map((id) => details.serviceNames?.[id] ?? RECORDED_SERVICE_NAMES.get(id) ?? id)
}

/** `A`, `A and B`, `A, B and C`. */
function listed(names: readonly string[]) {
  const last = names.at(-1)
  return names.length > 1 ? `${names.slice(0, -1).join(', ')} and ${last}` : (last ?? null)
}

/** `Exa reached its free limit`, `Exa and Brave Search reached their limit`. */
function limitText(services: readonly { readonly name: string; readonly free: boolean }[]) {
  const sentence = (group: readonly { readonly name: string }[], free: boolean) => {
    const limit = free ? 'free limit' : 'limit'
    const names = listed(group.map(({ name }) => name)) ?? ''
    return `${names} reached ${group.length > 1 ? 'their' : 'its'} ${limit}`
  }
  const free = services.filter((service) => service.free)
  const keyed = services.filter((service) => !service.free)
  return [
    free.length > 0 ? sentence(free, true) : null,
    keyed.length > 0 ? sentence(keyed, false) : null,
  ]
    .filter((part) => part !== null)
    .join(', and ')
}

/**
 * The services a search found at their limit, and whether another service answered all the same.
 * With none left, the search's own row says so; otherwise a line above it does.
 */
export function webSearchLimit(details: unknown) {
  if (!isMatching(limitPattern, details) || details.limitReached.length === 0) return null
  return {
    text: limitText(details.limitReached),
    answered: answeringServices(details).length > 0,
  }
}

function searchLabel(args: JsonObject, details: unknown) {
  const queries = arrayLength(args, 'queries') ?? 0
  const services = listed(answeringServices(details))
  const limit = webSearchLimit(details)
  if (limit && !limit.answered) {
    return label({ running: 'Searching the web', done: limit.text }, null, 'web search')
  }
  return label(
    {
      running: 'Searching the web',
      done: services ? `Searched the web with ${services}` : 'Searched the web',
    },
    queries > 1 ? `${String(queries)} queries` : (stringArg(args, 'query') ?? null),
    'web search',
  )
}

function fetchLabel(args: JsonObject) {
  const urls = arrayLength(args, 'urls') ?? 0
  return label(
    { running: 'Reading', done: 'Read' },
    urls > 1 ? plural(urls, 'page') : stringArg(args, 'url'),
    'page read',
    ' ',
  )
}

const WEB_LABELS: ReadonlyMap<string, (args: JsonObject, details: unknown) => ToolLabel> = new Map<
  string,
  (args: JsonObject, details: unknown) => ToolLabel
>([
  ['web_search', searchLabel],
  ['fetch_content', fetchLabel],
  [
    'get_search_content',
    () => label({ running: 'Reading saved results', done: 'Read saved results' }, null, 'results'),
  ],
  [
    'source_check',
    (args) =>
      label(
        { running: 'Checking sources', done: 'Checked sources' },
        stringArg(args, 'claim'),
        'source check',
      ),
  ],
])

/** The label of a web search fork tool, null for any other tool. */
export function webAccessLabel(name: string, args: JsonObject, details: unknown) {
  return WEB_LABELS.get(name)?.(args, details) ?? null
}
