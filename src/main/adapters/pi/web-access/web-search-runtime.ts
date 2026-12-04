import type { Settings } from '@shared/types/settings'
import { searchServicesInUse, webSearchService } from '@shared/types/web-search'
import {
  DEFAULT_WEB_SEARCH_SETTINGS,
  type WebSearchSettings,
} from '@shared/types/web-search-settings'
import { Effect } from 'effect'
import { createLogger } from '../../../logger'
import { openWaggleWebSearchConfig } from './web-access-config'

const logger = createLogger('pi/web-search')

/**
 * The web search every Run in this process gets. The fork reads its settings from here on every
 * use (web-access-extension.ts), so what the last Run read applies to every Session's next search.
 */
export interface WebSearchRuntime {
  /** Off: Sessions are not offered the web tools. */
  readonly enabled: boolean
  /** The fork's settings, keys included. */
  readonly config: ReturnType<typeof openWaggleWebSearchConfig>
  /** Free services that search without a key, so their limit is their free limit. */
  readonly keyless: ReadonlySet<string>
  /** Whether the agent may use the Browser preview when no search service is left. */
  readonly browserPreview: boolean
  /** The names of the user's own services, by id. */
  readonly serviceNames: Readonly<Record<string, string>>
}

export interface WebSearchRuntimeInput {
  readonly settings: WebSearchSettings
  readonly keys: Readonly<Record<string, string>>
  readonly browserPreview: boolean
}

function runtimeFor(input: WebSearchRuntimeInput) {
  const saved = new Set(Object.keys(input.keys))
  const runtime: WebSearchRuntime = {
    enabled: input.settings.enabled,
    config: openWaggleWebSearchConfig({ settings: input.settings, keys: input.keys }),
    keyless: new Set(
      searchServicesInUse(input.settings, saved).filter(
        (id) => webSearchService(id)?.free === true && !saved.has(id),
      ),
    ),
    browserPreview: input.browserPreview,
    serviceNames: Object.fromEntries(
      input.settings.customServices.map((service) => [service.id, service.name]),
    ),
  }
  return runtime
}

let current = runtimeFor({ settings: DEFAULT_WEB_SEARCH_SETTINGS, keys: {}, browserPreview: true })
/** The keys `current` was made with, which a failed read keeps. */
let currentKeys: WebSearchRuntimeInput['keys'] = {}

export function webSearchRuntime() {
  return current
}

export function applyWebSearchSettings(input: WebSearchRuntimeInput) {
  current = runtimeFor(input)
  currentKeys = input.keys
}

interface WebSearchSettingsSource {
  readonly get: () => Effect.Effect<
    Pick<Settings, 'webSearch' | 'enableAgentBrowserAccess'>,
    unknown
  >
}

interface WebSearchKeySource {
  readonly keys: () => Promise<Readonly<Record<string, string>>>
}

/** The saved keys, or when they cannot be read, the keys web search has now. */
function savedKeys(source: WebSearchKeySource) {
  return Effect.tryPromise(() => source.keys()).pipe(
    Effect.catchCause((cause) =>
      Effect.sync(() => {
        logger.warn('Could not read the web search keys; keeping the last ones', {
          cause: String(cause),
        })
        return currentKeys
      }),
    ),
  )
}

/**
 * Reads Settings > Web search and the saved keys when a Run starts, so a change applies to the
 * next message without a restart. A failed read leaves the last settings, or the last keys, in
 * place.
 */
export function refreshWebSearchRuntime(
  settings: WebSearchSettingsSource,
  keys: WebSearchKeySource,
) {
  return Effect.gen(function* () {
    const snapshot = yield* settings.get()
    const webSearch = snapshot.webSearch
    const saved = webSearch.enabled ? yield* savedKeys(keys) : {}
    applyWebSearchSettings({
      settings: webSearch,
      keys: saved,
      browserPreview: snapshot.enableAgentBrowserAccess,
    })
  }).pipe(
    Effect.catchCause((cause) =>
      Effect.sync(() => {
        logger.warn('Could not read the web search settings; keeping the last ones', {
          cause: String(cause),
        })
      }),
    ),
  )
}
