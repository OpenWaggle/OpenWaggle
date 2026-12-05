/**
 * The search services Settings > Web search (ADR 0077) offers, and the rules that read its value
 * (web-search-settings.ts) before OpenWaggle turns it into the settings of its web search fork,
 * `@openwaggle/web-access`. Keys are not here: they live in the encrypted web search key store, by
 * service id.
 */
import {
  AUTOMATIC_WEB_SEARCH,
  DEFAULT_WEB_SEARCH_SETTINGS,
  type WebSearchCustomService,
  type WebSearchOrderEntry,
  type WebSearchSettings,
} from './web-search-settings'

/** A service Search with offers, as the fork names it. */
export interface WebSearchServiceInfo {
  readonly id: string
  readonly name: string
  /** The fork's setting that takes the service's key; absent for a service that takes none. */
  readonly keyField?: string
  /** Usable without a key: Exa's keyless endpoint, and the services that take no key at all. */
  readonly free?: boolean
  /** The service writes its answer with a model, which the fork's retrieval-only rule holds back. */
  readonly model?: boolean
  /** Listed behind "N more services". */
  readonly more?: boolean
  /** What the row says in place of "Needs a key." or "Ready.". */
  readonly description?: string
}

const NO_KEY = 'No key.'

/**
 * The fork's search services that take one key or none. Services that need an address (SearXNG,
 * degoog, a self-hosted Firecrawl, 9router), an account id (Cloudflare) or a Pi sign-in (Kimi) are
 * not offered.
 */
export const WEB_SEARCH_SERVICES: readonly WebSearchServiceInfo[] = [
  {
    id: 'exa',
    name: 'Exa',
    keyField: 'exaApiKey',
    free: true,
    description: 'Free, with a limit. A key lifts the limit.',
  },
  {
    id: 'duckduckgo',
    name: 'DuckDuckGo',
    free: true,
    // The fork's own pacing (duckduckgo-rate-limit.ts), which keeps DuckDuckGo's robot check away.
    description: `${NO_KEY} At most 10 searches in 10 minutes.`,
  },
  {
    id: 'openai',
    name: 'OpenAI',
    keyField: 'openaiApiKey',
    model: true,
    description: 'Sign in with ChatGPT under Connections, or add a key.',
  },
  { id: 'brave', name: 'Brave Search', keyField: 'braveApiKey' },
  { id: 'tavily', name: 'Tavily', keyField: 'tavilyApiKey' },
  { id: 'perplexity', name: 'Perplexity', keyField: 'perplexityApiKey' },
  { id: 'gemini', name: 'Gemini', keyField: 'geminiApiKey', model: true, more: true },
  { id: 'kagi', name: 'Kagi', keyField: 'kagiApiKey', more: true },
  { id: 'jina', name: 'Jina', keyField: 'jinaApiKey', more: true },
  { id: 'parallel', name: 'Parallel', keyField: 'parallelApiKey', more: true },
  { id: 'anysearch', name: 'AnySearch', free: true, more: true, description: NO_KEY },
  { id: 'keenable', name: 'Keenable', free: true, more: true, description: NO_KEY },
  { id: 'bocha', name: 'Bocha', keyField: 'bochaApiKey', more: true },
  { id: 'baizhi', name: 'Baizhi', keyField: 'baizhiApiKey', more: true },
  { id: 'ceramic', name: 'Ceramic', keyField: 'ceramicApiKey', more: true },
  { id: 'deepseek', name: 'DeepSeek', keyField: 'deepseekApiKey', more: true },
  { id: 'linkup', name: 'Linkup', keyField: 'linkupApiKey', more: true },
  { id: 'mistral', name: 'Mistral', keyField: 'mistralApiKey', model: true, more: true },
  { id: 'ollama', name: 'Ollama', keyField: 'ollamaApiKey', more: true },
  { id: 'querit', name: 'Querit', keyField: 'queritApiKey', more: true },
  { id: 'searchinfinity', name: 'Searchinfinity', keyField: 'searchinfinityApiKey', more: true },
  { id: 'tabstack', name: 'Tabstack', keyField: 'tabstackApiKey', model: true, more: true },
  { id: 'tinyfish', name: 'TinyFish', keyField: 'tinyfishApiKey', more: true },
  { id: 'valyu', name: 'Valyu', keyField: 'valyuApiKey', more: true },
  { id: 'xai', name: 'xAI', keyField: 'xaiApiKey', model: true, more: true },
  { id: 'you', name: 'You.com', keyField: 'youApiKey', more: true },
  { id: 'zai', name: 'Z.ai', keyField: 'zaiApiKey', more: true },
]

/** Keys the Advanced PDFs choice reads besides the search services' own. */
export const WEB_SEARCH_PDF_KEY_FIELDS: Readonly<Record<string, string>> = {
  datalab: 'datalabApiKey',
}

/** A key to save for a search service or a PDF reader; the store keeps it encrypted. */
export interface SaveWebSearchKeyInput {
  readonly service: string
  readonly key: string
}

export const CUSTOM_WEB_SEARCH_PREFIX = 'custom-'

const SERVICES_BY_ID = new Map(WEB_SEARCH_SERVICES.map((service) => [service.id, service]))

export function webSearchService(id: string) {
  return SERVICES_BY_ID.get(id)
}

/** The fork's setting for the key saved under `id`, a search service or a PDF reader. */
export function webSearchKeyField(id: string) {
  return SERVICES_BY_ID.get(id)?.keyField ?? WEB_SEARCH_PDF_KEY_FIELDS[id]
}

/** A custom service's address: HTTPS, as the fork requires, with no query string. */
export function isCustomWebSearchUrl(url: string) {
  return /^https:\/\/[^\s/?#]+\.[^\s?#]+$/.test(url)
}

function usableCustomService(service: WebSearchCustomService) {
  return service.id.startsWith(CUSTOM_WEB_SEARCH_PREFIX) && isCustomWebSearchUrl(service.url)
}

/**
 * A decoded setting with what this build cannot use dropped: services it does not know, a service
 * listed twice in the order, and custom services that are not HTTPS. Nothing stored is the default.
 */
export function resolveWebSearchSettings(stored: WebSearchSettings | undefined) {
  if (stored === undefined) return DEFAULT_WEB_SEARCH_SETTINGS
  const customServices = stored.customServices.filter(usableCustomService)
  const known = (id: string) =>
    SERVICES_BY_ID.has(id) || customServices.some((entry) => entry.id === id)
  const seen = new Set<string>()
  const order = stored.order.filter((entry) => {
    if (!known(entry.service) || seen.has(entry.service)) return false
    seen.add(entry.service)
    return true
  })
  const settings: WebSearchSettings = {
    ...stored,
    service: known(stored.service) ? stored.service : AUTOMATIC_WEB_SEARCH,
    order,
    customServices,
  }
  return settings
}

/** Whether `id` can search now: Automatic, a free service, one with a saved key, or the user's own. */
export function webSearchServiceUsable(
  id: string,
  keys: ReadonlySet<string>,
  settings: WebSearchSettings,
) {
  if (id === AUTOMATIC_WEB_SEARCH) return true
  if (settings.customServices.some((service) => service.id === id)) return true
  const service = SERVICES_BY_ID.get(id)
  return service !== undefined && (service.free === true || keys.has(id))
}

/** A service with no key to add, such as DuckDuckGo: nothing the user sets up makes it answer more. */
function takesNoKey(id: string) {
  const service = SERVICES_BY_ID.get(id)
  return service?.free === true && service.keyField === undefined
}

/**
 * `entries` with `joining` put ahead of the no-key services `entries` ends with, DuckDuckGo by
 * default, so a search reaches a key the user added before the service that allows the fewest
 * searches.
 */
export function aheadOfLastResort(
  entries: readonly WebSearchOrderEntry[],
  joining: readonly WebSearchOrderEntry[],
) {
  const lastResortFrom = entries.findLastIndex((entry) => !takesNoKey(entry.service)) + 1
  return [...entries.slice(0, lastResortFrom), ...joining, ...entries.slice(lastResortFrom)]
}

/**
 * Order for Automatic: the user's order for the services usable now, then the usable ones it does
 * not list yet. A service the user gave a key, or added, joins checked, ahead of the no-key
 * services the order ends with (`aheadOfLastResort`); a free one joins unchecked, at the end.
 */
export function automaticOrder(settings: WebSearchSettings, keys: ReadonlySet<string>) {
  const usable = (id: string) => webSearchServiceUsable(id, keys, settings)
  const listed = settings.order.filter((entry) => usable(entry.service))
  const added = [
    ...WEB_SEARCH_SERVICES.map((service) => service.id),
    ...settings.customServices.map((service) => service.id),
  ]
    .filter((id) => usable(id) && !listed.some((entry) => entry.service === id))
    .map((id) => ({ service: id, on: SERVICES_BY_ID.get(id)?.free !== true }))
  const entries = [
    ...aheadOfLastResort(
      listed,
      added.filter((entry) => entry.on),
    ),
    ...added.filter((entry) => !entry.on),
  ]
  // A key removed can leave nothing checked; Automatic always has a service to try.
  if (entries.some((entry) => entry.on)) return entries
  return entries.map((entry, index) => (index === 0 ? { ...entry, on: true } : entry))
}

/** The services a search tries, in order: the chosen one, or the checked ones under Automatic. */
export function searchServicesInUse(settings: WebSearchSettings, keys: ReadonlySet<string>) {
  if (
    settings.service !== AUTOMATIC_WEB_SEARCH &&
    webSearchServiceUsable(settings.service, keys, settings)
  ) {
    return [settings.service]
  }
  return automaticOrder(settings, keys)
    .filter((entry) => entry.on)
    .map((entry) => entry.service)
}

/**
 * The services in use that search without a key: a free one with none saved. Their limit is their
 * free limit, and a refusal from one leaves the user no key to fix.
 */
export function keylessServicesInUse(settings: WebSearchSettings, keys: ReadonlySet<string>) {
  return searchServicesInUse(settings, keys).filter(
    (id) => SERVICES_BY_ID.get(id)?.free === true && !keys.has(id),
  )
}
