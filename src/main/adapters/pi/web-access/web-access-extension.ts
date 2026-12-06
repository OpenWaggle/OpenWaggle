import type { ExtensionAPI, InlineExtension, ToolDefinition } from '@earendil-works/pi-coding-agent'
import { createLogger } from '../../../logger'
import { lazyModule } from '../../../utils/lazy-module'
import { boundMember } from '../mcp/mcp-openwaggle-surface'
import { announceOnDemandTools, onDemandToolRegistration } from '../openwaggle-on-demand-tools'
import { loadWebAccessModule } from './web-access-module'
import { createSearchLimitFallback } from './web-search-limit'
import { webSearchRuntime } from './web-search-runtime'

const logger = createLogger('pi/web-access')

/** The name OpenWaggle gives a web service that asks which integration calls it, such as Exa. */
export const OPENWAGGLE_WEB_ACCESS_INTEGRATION_NAME = 'openwaggle'

declare const __OW_MAIN_LAZY_MODULES__: boolean | undefined

/**
 * The fork is about 90 modules with their HTML and PDF readers, loaded when a Session loads its
 * extensions. A built app keeps them in a file of its own beside the main bundle, so no process
 * reads or compiles them at startup (web-access-module-file.ts); the build sets
 * `__OW_MAIN_LAZY_MODULES__` and so drops the import of the package from the main bundle.
 * Anything else that runs this source, such as a test, imports the package.
 */
const loadWebAccess = lazyModule(() =>
  typeof __OW_MAIN_LAZY_MODULES__ === 'undefined'
    ? import('@openwaggle/web-access')
    : loadWebAccessModule(),
)

const WEB_ACCESS_RULE =
  'Web search and page reading (web_search, fetch_content, get_search_content, source_check) load with tool_search or run from codemode.'

/** `web_search` with the Browser preview fallback once no search service is left. */
function withSearchLimitFallback(tool: ToolDefinition) {
  if (tool.name !== 'web_search') return tool
  const fallback = createSearchLimitFallback(webSearchRuntime)
  const wrapped: ToolDefinition = {
    ...tool,
    execute: async (...args) => fallback(await tool.execute(...args)),
  }
  return wrapped
}

/** The fork's tools register as OpenWaggle on-demand tools: deferred, without prompt snippets. */
function withOnDemandTools(pi: ExtensionAPI) {
  const { registerTool } = onDemandToolRegistration(pi)
  const register = (tool: ToolDefinition) => {
    registerTool(withSearchLimitFallback(tool))
  }
  return new Proxy(pi, {
    get: (target, property) =>
      property === 'registerTool' ? register : boundMember(target, property),
  })
}

/**
 * Web search and page reading in every Session: OpenWaggle's fork of `pi-web-access`, with
 * Settings > Web search and its keys (`webSearchRuntime`, read again on every use) in place of
 * `web-search.json` and the environment. Its four tools are on-demand tools, so the first request carries one rule instead
 * of their schemas. Replaceable, like Pi's built-in extensions: another extension that registers
 * `web_search` takes over instead of conflicting.
 */
export function openWaggleWebAccessExtension(load: typeof loadWebAccess = loadWebAccess) {
  const extension: InlineExtension = {
    name: 'web-access',
    factory: async (pi) => {
      const { createWebAccessExtension } = await load().catch((error: unknown) => {
        // Pi records a failed inline extension and carries on, and nothing else reports it.
        logger.warn('Could not load web search; this Session has no web search tools', {
          error: error instanceof Error ? error.message : String(error),
        })
        throw error
      })
      const webAccess = createWebAccessExtension({
        integrationName: OPENWAGGLE_WEB_ACCESS_INTEGRATION_NAME,
        config: () => webSearchRuntime().config,
      })
      webAccess(withOnDemandTools(pi))
      announceOnDemandTools(pi, { rule: WEB_ACCESS_RULE })
    },
    replaceable: true,
  }
  return extension
}
