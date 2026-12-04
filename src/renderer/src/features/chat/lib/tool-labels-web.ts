import { isMatching, P } from '@diegogbrisa/ts-match'
import type { JsonObject } from '@shared/types/json'
import { arrayLength, label, plural, stringArg, type ToolLabel } from './tool-label-parts'

/**
 * Labels for the tools of OpenWaggle's web search fork (`@openwaggle/web-access`). A search names
 * the services that answered it, which only its result knows: the fork's `details.queryProviders`
 * lists each query's.
 */

/** Service names by the fork's provider id; another id shows as it is. */
const SERVICE_NAMES: ReadonlyMap<string, string> = new Map([
  ['exa', 'Exa'],
  ['openai', 'OpenAI'],
])

const answeredPattern = { queryProviders: P.array({ providers: P.array(P.string) }) }

function answeringServices(details: unknown) {
  if (!isMatching(answeredPattern, details)) return []
  const ids = new Set(details.queryProviders.flatMap((query) => query.providers))
  return [...ids].map((id) => SERVICE_NAMES.get(id) ?? id)
}

/** `A`, `A and B`, `A, B and C`. */
function listed(names: readonly string[]) {
  const last = names.at(-1)
  return names.length > 1 ? `${names.slice(0, -1).join(', ')} and ${last}` : (last ?? null)
}

function searchLabel(args: JsonObject, details: unknown) {
  const queries = arrayLength(args, 'queries') ?? 0
  const services = listed(answeringServices(details))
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
