import {
  keylessServicesInUse,
  searchServicesInUse,
  webSearchKeyField,
  webSearchService,
} from '@shared/types/web-search'
import {
  AUTOMATIC_WEB_SEARCH,
  DEFAULT_WEB_SEARCH_SETTINGS,
  type WebSearchSettings,
} from '@shared/types/web-search-settings'

/**
 * The settings OpenWaggle gives its web search fork, `@openwaggle/web-access` (ADR 0077), in place
 * of the `web-search.json` a Pi user writes. The fork reads nothing else: no `web-search.json` and
 * no environment variable. They come from Settings > Web search and the web search key store.
 */
export interface OpenWaggleWebSearchInput {
  readonly settings?: WebSearchSettings
  /** Saved keys by service id, such as `exa`. */
  readonly keys?: Readonly<Record<string, string>>
}

/**
 * A search moves on to the next service when one fails this way or reaches its limit. The fork
 * accepts no kind for a refusal (HTTP 401, 403 or 404, a bad request), which ends the search so the
 * user can fix a key; a service called without a key moves on from those too (`searchRoute`).
 */
const FALLBACK_ON = ['quota', 'transient', 'network', 'invalid-response', 'unsupported']
/** The fork's commands open its review window or manage its settings files and browser cookies. */
const COMMANDS = ['websearch', 'curator', 'search', 'google-account']
const PDF_PROVIDERS = { local: 'unpdf', datalab: 'datalab', gemini: 'gemini' } as const
const OPENAI = 'openai'
const GEMINI = 'gemini'

const COMMANDS_OFF: Readonly<Record<string, { readonly enabled: false }>> = Object.fromEntries(
  COMMANDS.map((command) => [command, { enabled: false }] as const),
)

/**
 * A key the fork reads as a literal. It reads `$NAME` as an environment variable and `!command`
 * as a command to run, and `$` escapes both.
 */
function literalKey(value: string) {
  return value.startsWith('$') || value.startsWith('!') ? `$${value}` : value
}

function keyFields(keys: Readonly<Record<string, string>>) {
  const fields: Record<string, string> = {}
  for (const [id, value] of Object.entries(keys)) {
    const field = webSearchKeyField(id)
    if (field) fields[field] = literalKey(value)
  }
  return fields
}

/**
 * Where searches go. A chosen service takes every search alone. Automatic tries the checked
 * services in the user's order. OpenAI leads only when the Session's model runs on a ChatGPT
 * sign-in (`currentModelSubscriptionOnly`): a GPT model on an OpenAI key or on Azure starts at the
 * next service, so Automatic adds no per-search charge to that account. When the user checks
 * OpenAI in the order, Automatic tries it there instead, with any OpenAI sign-in or key.
 *
 * A service called without a key, Exa and DuckDuckGo by default, hands the search on after any
 * failure (`fallbackOnAnyFailureFrom`): if Exa closed its keyless endpoint, its refusal would
 * otherwise end every new user's search with DuckDuckGo untried.
 */
function searchRoute(settings: WebSearchSettings, saved: ReadonlySet<string>) {
  const services = searchServicesInUse(settings, saved)
  if (settings.service !== AUTOMATIC_WEB_SEARCH && services[0] === settings.service) {
    return { services, config: { provider: settings.service } }
  }
  const ordered = services.includes(OPENAI)
  const providers = ordered ? services : [OPENAI, ...services]
  const keyless = keylessServicesInUse(settings, saved)
  return {
    services: providers,
    config: {
      searchRouting: {
        providers,
        useCurrentModel: !ordered,
        ...(ordered ? {} : { currentModelSubscriptionOnly: true }),
        fallbackOn: FALLBACK_ON,
        ...(keyless.length > 0 ? { fallbackOnAnyFailureFrom: keyless } : {}),
      },
    },
  }
}

/** The user's own services: a question goes to `url` as `q`, and results come back in `results`. */
function customProviders(settings: WebSearchSettings) {
  if (settings.customServices.length === 0) return {}
  return {
    customSearchProviders: Object.fromEntries(
      settings.customServices.map((service) => [
        service.id,
        {
          url: service.url,
          query: { q: '{query}', count: '{count}' },
          results: 'results',
          fields: { title: 'title', url: 'url', snippet: 'snippet' },
        },
      ]),
    ),
  }
}

/** The PDF reader: the chosen one when it has the key it needs, else this computer. */
function pdfProvider(settings: WebSearchSettings, saved: ReadonlySet<string>) {
  return settings.pdf === 'local' || saved.has(settings.pdf) ? PDF_PROVIDERS[settings.pdf] : 'unpdf'
}

/**
 * Retrieval only: no summaries, page answers, query rewrites or other model call the fork would
 * make, so no review window either, except for what a control turns on. A model service answers
 * searches only while it is in use.
 */
function retrievalOnly(input: {
  readonly settings: WebSearchSettings
  readonly services: readonly string[]
  readonly videoAnalysis: boolean
  readonly pdf: string
}) {
  return {
    allowSearchProviders: input.services.filter((id) => webSearchService(id)?.model === true),
    allowRoutes: [
      ...(input.settings.summaries ? ['summary'] : []),
      ...(input.videoAnalysis ? ['video'] : []),
      ...(input.pdf === GEMINI ? ['pdf'] : []),
    ],
  }
}

export function openWaggleWebSearchConfig(input: OpenWaggleWebSearchInput = {}) {
  const settings = input.settings ?? DEFAULT_WEB_SEARCH_SETTINGS
  const keys = input.keys ?? {}
  const saved = new Set(Object.keys(keys))
  const route = searchRoute(settings, saved)
  const videoAnalysis = settings.video && (saved.has(GEMINI) || settings.browserSignIn)
  const pdf = pdfProvider(settings, saved)
  return {
    ...route.config,
    webSearch: { allowedProviders: route.services },
    ...customProviders(settings),
    retrievalOnly: retrievalOnly({ settings, services: route.services, videoAnalysis, pdf }),
    ...(settings.summaries ? { workflow: 'auto-summary' } : {}),
    commands: COMMANDS_OFF,
    // OpenWaggle declares the tools as on-demand tools (web-access-extension.ts), so the fork
    // registers no `web_enable` and leaves their activation alone.
    toolExposure: 'deferred',
    toolActivation: 'none',
    allowBrowserCookies: settings.browserSignIn,
    // Page reading stays on this machine unless hosted readers may fetch a page that refuses.
    fetchRouting: { allowRemoteHostedProviders: settings.hostedReaders },
    githubClone: { enabled: settings.githubClone },
    youtube: { enabled: videoAnalysis },
    video: { enabled: videoAnalysis },
    pdf: { provider: pdf },
    ...keyFields(keys),
  }
}
