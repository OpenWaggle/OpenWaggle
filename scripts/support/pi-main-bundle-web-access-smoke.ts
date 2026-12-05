/**
 * The web search fork inside a bundle built with OpenWaggle's main configuration. The main build
 * keeps it in a file of its own beside the main bundle (scripts/vite/main-lazy-modules.ts), which
 * holds no Pi: the main bundle hands it its own Pi, TypeBox and undici when it loads it. Only a
 * bundle shows whether that works, so this loads the emitted file the way the app does, registers
 * the fork's tools in a Pi session and searches with DuckDuckGo, whose results the fork reads with
 * the HTML reader bundled in the file. The network is not used: `fetch` answers with a results page.
 */
import path from 'node:path'
import { DEFAULT_WEB_SEARCH_SETTINGS } from '@shared/types/web-search-settings'

const WEB_ACCESS_TOOLS = ['fetch_content', 'get_search_content', 'source_check', 'web_search']
const SEARCH_RESULT_URL = 'https://openwaggle.ai/docs/web-search-smoke'
const DUCKDUCKGO_ORIGIN = 'https://html.duckduckgo.com'

const loadPi = () => import('@earendil-works/pi-coding-agent')
type PiSdk = Awaited<ReturnType<typeof loadPi>>

function smokeFailure(message: string) {
  return new Error(`Pi main bundle smoke: ${message}`)
}

function resultText(result: { readonly content: readonly { readonly type: string }[] }) {
  return result.content
    .map((block) => ('text' in block && typeof block.text === 'string' ? block.text : ''))
    .join('\n')
}

function duckDuckGoPage() {
  return new Response(
    `<html><body><div class="result"><a class="result__a" href="${SEARCH_RESULT_URL}">Web search smoke</a>` +
      '<a class="result__snippet">Web search smoke</a></div></body></html>',
    { headers: { 'content-type': 'text/html' } },
  )
}

/** Answers DuckDuckGo's results page and refuses every other address, until `restore` runs. */
function answerDuckDuckGo() {
  const original = globalThis.fetch
  const requested: string[] = []
  globalThis.fetch = (input) => {
    const origin = new URL(input instanceof Request ? input.url : String(input)).origin
    requested.push(origin)
    return Promise.resolve(
      origin === DUCKDUCKGO_ORIGIN ? duckDuckGoPage() : new Response('', { status: 503 }),
    )
  }
  return {
    requested,
    restore: () => {
      globalThis.fetch = original
    },
  }
}

export async function checkBundledWebAccess(pi: PiSdk, workDirectory: string) {
  const [{ loadWebAccessModule }, { openWaggleWebSearchConfig }] = await Promise.all([
    import('../../src/main/adapters/pi/web-access/web-access-module'),
    import('../../src/main/adapters/pi/web-access/web-access-config'),
  ])
  const webAccess = await loadWebAccessModule()
  const config = openWaggleWebSearchConfig({
    settings: { ...DEFAULT_WEB_SEARCH_SETTINGS, service: 'duckduckgo' },
  })
  const agentDir = path.join(workDirectory, 'web-access-agent')
  const settingsManager = pi.SettingsManager.inMemory()
  const resourceLoader = new pi.DefaultResourceLoader({
    cwd: workDirectory,
    agentDir,
    settingsManager,
    noSkills: true,
    noPromptTemplates: true,
    noThemes: true,
    noContextFiles: true,
    extensionFactories: [
      {
        name: 'web-access',
        factory: webAccess.createWebAccessExtension({
          integrationName: 'openwaggle',
          config: () => config,
        }),
      },
    ],
  })
  await resourceLoader.reload()
  const { session } = await pi.createAgentSession({
    cwd: workDirectory,
    agentDir,
    resourceLoader,
    settingsManager,
    sessionManager: pi.SessionManager.inMemory(workDirectory),
    modelRuntime: await pi.ModelRuntime.create({
      authPath: path.join(agentDir, 'auth.json'),
      modelsPath: path.join(agentDir, 'models.json'),
    }),
  })
  const network = answerDuckDuckGo()
  try {
    await session.bindExtensions({})
    const registered = session.getAllTools().map((tool) => tool.name)
    const missing = WEB_ACCESS_TOOLS.filter((name) => !registered.includes(name))
    if (missing.length > 0) {
      throw smokeFailure(`the web access module registered no ${missing.join(', ')}`)
    }
    session.setActiveToolsByName([...session.getActiveToolNames(), 'web_search'])
    const search = session.agent.state.tools.find((tool) => tool.name === 'web_search')
    if (!search) throw smokeFailure('web_search is not an active tool')
    const found = resultText(await search.execute('smoke-web-search', { query: 'openwaggle' }))
    if (!found.includes(SEARCH_RESULT_URL)) {
      throw smokeFailure(
        `web_search returned ${found} after asking ${network.requested.join(', ') || 'nothing'}`,
      )
    }
    return `${String(WEB_ACCESS_TOOLS.length)} tools, one DuckDuckGo search read`
  } finally {
    network.restore()
    session.dispose()
  }
}
