import type { ExtensionAPI, InlineExtension, ToolDefinition } from '@earendil-works/pi-coding-agent'
import { lazyModule } from '../../../utils/lazy-module'
import { boundMember } from '../mcp/mcp-openwaggle-surface'
import { announceOnDemandTools, onDemandToolRegistration } from '../openwaggle-on-demand-tools'
import { createSearchLimitFallback } from './web-search-limit'
import { webSearchRuntime } from './web-search-runtime'

/** The name OpenWaggle gives a web service that asks which integration calls it, such as Exa. */
export const OPENWAGGLE_WEB_ACCESS_INTEGRATION_NAME = 'openwaggle'

/**
 * The fork is about 60 modules with their HTML and PDF readers. Every process evaluates the main
 * bundle's static graph at startup (lazy-module.ts), so it loads when a Session loads its
 * extensions instead.
 */
const loadWebAccess = lazyModule(() => import('@openwaggle/web-access'))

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
export function openWaggleWebAccessExtension() {
  const extension: InlineExtension = {
    name: 'web-access',
    factory: async (pi) => {
      const { createWebAccessExtension } = await loadWebAccess()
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
