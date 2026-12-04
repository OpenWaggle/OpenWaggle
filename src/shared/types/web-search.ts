/**
 * Settings > Web search (ADR 0076): one app-wide setting that OpenWaggle turns into the settings of
 * its web search fork, `@openwaggle/web-access`. Keys are not here: they live in the encrypted
 * web search key store, by service id.
 */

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
  {
    id: 'duckduckgo',
    name: 'DuckDuckGo',
    free: true,
    more: true,
    description: `${NO_KEY} Often stopped by a robot check.`,
  },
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

export const WEB_SEARCH_PDF_READERS = ['local', 'datalab', 'gemini'] as const
export type WebSearchPdfReader = (typeof WEB_SEARCH_PDF_READERS)[number]

/** A key to save for a search service or a PDF reader; the store keeps it encrypted. */
export interface SaveWebSearchKeyInput {
  readonly service: string
  readonly key: string
}

export const AUTOMATIC_WEB_SEARCH = 'auto'
export const CUSTOM_WEB_SEARCH_PREFIX = 'custom-'

export interface WebSearchOrderEntry {
  readonly service: string
  /** Off keeps the service listed under Order for Automatic without trying it. */
  readonly on: boolean
}

/** A service the user added: it takes a question at `url` and returns a list of results. */
export interface WebSearchCustomService {
  readonly id: string
  readonly name: string
  readonly url: string
}

export interface WebSearchSettings {
  /** Off: no Session is offered the web tools. */
  readonly enabled: boolean
  /** Automatic, or the one service every search uses. */
  readonly service: string
  /** Order for Automatic, as the user left it; `automaticOrder` adds the services not in it yet. */
  readonly order: readonly WebSearchOrderEntry[]
  readonly customServices: readonly WebSearchCustomService[]
  /** Where a PDF is turned into text. */
  readonly pdf: WebSearchPdfReader
  /** Pages that refuse a visit: a hosted reader may fetch them, and receives their address. */
  readonly hostedReaders: boolean
  /** GitHub links: clone the repository to read its files. */
  readonly githubClone: boolean
  /** YouTube and video: a model answers questions about a video. It needs Gemini. */
  readonly video: boolean
  /** Browser sign-in for Gemini: reads the browser's cookies. */
  readonly browserSignIn: boolean
  /** Summaries: a small model summarizes results first, on the user's credits. */
  readonly summaries: boolean
}

export const DEFAULT_WEB_SEARCH_SETTINGS: WebSearchSettings = {
  enabled: true,
  service: AUTOMATIC_WEB_SEARCH,
  order: [{ service: 'exa', on: true }],
  customServices: [],
  pdf: 'local',
  hostedReaders: false,
  githubClone: true,
  video: true,
  browserSignIn: false,
  summaries: false,
}

const SERVICES_BY_ID = new Map(WEB_SEARCH_SERVICES.map((service) => [service.id, service]))

export function webSearchService(id: string) {
  return SERVICES_BY_ID.get(id)
}

/** The fork's setting for the key saved under `id`, a search service or a PDF reader. */
export function webSearchKeyField(id: string) {
  return SERVICES_BY_ID.get(id)?.keyField ?? WEB_SEARCH_PDF_KEY_FIELDS[id]
}

function isRecord(value: unknown): value is Readonly<Record<string, unknown>> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function boolean(raw: Readonly<Record<string, unknown>>, key: keyof WebSearchSettings) {
  const value = raw[key]
  const fallback = DEFAULT_WEB_SEARCH_SETTINGS[key]
  return typeof value === 'boolean' ? value : fallback === true
}

/** A custom service's address: HTTPS, as the fork requires, with no query string. */
export function isCustomWebSearchUrl(url: string) {
  return /^https:\/\/[^\s/?#]+\.[^\s?#]+$/.test(url)
}

function customServices(raw: unknown) {
  if (!Array.isArray(raw)) return []
  return raw.flatMap((entry: unknown) => {
    if (!isRecord(entry)) return []
    const { id, name, url } = entry
    if (typeof id !== 'string' || typeof name !== 'string' || typeof url !== 'string') return []
    if (!id.startsWith(CUSTOM_WEB_SEARCH_PREFIX) || !isCustomWebSearchUrl(url)) return []
    return [{ id, name, url }]
  })
}

function order(raw: unknown, known: (id: string) => boolean) {
  if (!Array.isArray(raw)) return DEFAULT_WEB_SEARCH_SETTINGS.order
  const seen = new Set<string>()
  return raw.flatMap((entry: unknown) => {
    if (!isRecord(entry) || typeof entry.service !== 'string' || typeof entry.on !== 'boolean') {
      return []
    }
    if (!known(entry.service) || seen.has(entry.service)) return []
    seen.add(entry.service)
    return [{ service: entry.service, on: entry.on }]
  })
}

/** The stored setting, with the default for anything that does not read. */
export function resolveWebSearchSettings(raw: unknown) {
  if (!isRecord(raw)) return DEFAULT_WEB_SEARCH_SETTINGS
  const custom = customServices(raw.customServices)
  const known = (id: string) => SERVICES_BY_ID.has(id) || custom.some((entry) => entry.id === id)
  const service = typeof raw.service === 'string' ? raw.service : AUTOMATIC_WEB_SEARCH
  const pdf = WEB_SEARCH_PDF_READERS.find((reader) => reader === raw.pdf)
  const settings: WebSearchSettings = {
    enabled: boolean(raw, 'enabled'),
    service: known(service) ? service : AUTOMATIC_WEB_SEARCH,
    order: order(raw.order, known),
    customServices: custom,
    pdf: pdf ?? DEFAULT_WEB_SEARCH_SETTINGS.pdf,
    hostedReaders: boolean(raw, 'hostedReaders'),
    githubClone: boolean(raw, 'githubClone'),
    video: boolean(raw, 'video'),
    browserSignIn: boolean(raw, 'browserSignIn'),
    summaries: boolean(raw, 'summaries'),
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

/**
 * Order for Automatic: the user's order for the services usable now, then the usable ones it does
 * not list yet. A service the user gave a key, or added, joins checked; a free one joins unchecked.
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
  const entries = [...listed, ...added]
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
