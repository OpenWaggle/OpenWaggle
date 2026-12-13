import { fauxAssistantMessage, fauxToolCall } from '@earendil-works/pi-ai'
import {
  DEFAULT_WEB_SEARCH_SETTINGS,
  type WebSearchSettings,
} from '@shared/types/web-search-settings'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { temporaryTestDirectory } from '../../../test-support/temporary-test-directory'
import { createPiProjectModelRuntime, createPiRuntimeServices } from '../pi-provider-catalog'
import { applyWebSearchSettings } from '../web-access/web-search-runtime'
import {
  cleanupOpenWagglePiSessions,
  createOpenWagglePiSession,
} from './openwaggle-pi-session.test-support'
import { writeProviderExtension } from './pi-provider-catalog.test-utils'
import {
  duckDuckGoPage,
  exaEvent,
  exaRequests,
  hostedSearchRequests,
  resultText,
  searchOnce,
  stubFetch,
  toolResult,
  toolResultDetails,
} from './pi-web-access-session.test-support'

afterEach(async () => {
  useWebSearchSettings({})
  await cleanupOpenWagglePiSessions()
})

function useWebSearchSettings(
  change: Partial<WebSearchSettings>,
  keys: Readonly<Record<string, string>> = {},
  browserPreview = true,
) {
  applyWebSearchSettings({
    settings: { ...DEFAULT_WEB_SEARCH_SETTINGS, ...change },
    keys,
    browserPreview,
  })
}

const WEB_ACCESS_EXTENSION = '<inline:web-access>'
/** Order for Automatic with DuckDuckGo unchecked, so a search stops at Exa. */
const EXA_ALONE = [
  { service: 'exa', on: true },
  { service: 'duckduckgo', on: false },
]

async function projectWithModel() {
  vi.stubEnv('PI_CODING_AGENT_DIR', await temporaryTestDirectory('openwaggle-pi-agent-'))
  const projectPath = await temporaryTestDirectory('openwaggle-web-access-')
  await writeProviderExtension(projectPath, 'local-provider')
  return projectPath
}

function loadedExtensions(services: Awaited<ReturnType<typeof createPiRuntimeServices>>) {
  return services.resourceLoader.getExtensions().extensions.map((extension) => extension.path)
}

describe('where OpenWaggle loads web search', () => {
  it("loads it for a Run's model runtime", async () => {
    const projectPath = await projectWithModel()

    const { services } = await createPiProjectModelRuntime({
      projectPath,
      modelReference: 'local-provider/offline-model',
    })

    expect(loadedExtensions(services)).toContain(WEB_ACCESS_EXTENSION)
  })

  it('leaves it out of the next Run once web search is turned off, tools and rule alike', async () => {
    const projectPath = await projectWithModel()
    useWebSearchSettings({ enabled: false })

    const { services } = await createPiProjectModelRuntime({
      projectPath,
      modelReference: 'local-provider/offline-model',
    })

    expect(loadedExtensions(services)).not.toContain(WEB_ACCESS_EXTENSION)
  })

  it('leaves it out of services that run no agent, such as the provider catalog and titles', async () => {
    const projectPath = await projectWithModel()

    const services = await createPiRuntimeServices(projectPath)

    expect(loadedExtensions(services)).not.toContain(WEB_ACCESS_EXTENSION)
  })
})

describe('web search in an OpenWaggle Pi session', () => {
  it('lets the agent search the web and read pages in a fresh Session with no key or setup', async () => {
    const { session } = await createOpenWagglePiSession()

    expect(session.getCallableToolNames()).toEqual(
      expect.arrayContaining(['web_search', 'fetch_content']),
    )
  })

  it('keeps the web tools off the first request, behind tool search like OpenWaggle on-demand tools', async () => {
    const { session } = await createOpenWagglePiSession()
    const webTools = session
      .getAllTools()
      .filter((tool) => tool.name === 'web_search' || tool.name === 'fetch_content')

    expect(session.getActiveToolNames()).not.toContain('web_search')
    expect(session.getActiveToolNames()).toContain('tool_search')
    expect(
      webTools.map((tool) => [
        tool.name,
        tool.exposure,
        tool.namespace?.name,
        tool.promptGuidelines,
      ]),
    ).toEqual([
      ['web_search', 'deferred', 'openwaggle', undefined],
      ['fetch_content', 'deferred', 'openwaggle', undefined],
    ])
  })

  it("searches through Exa's keyless endpoint under OpenWaggle's name, whatever the environment holds", async () => {
    vi.stubEnv('EXA_API_KEY', 'a key the user set for the pi command')
    const requests = exaRequests()
    const { session, faux } = await createOpenWagglePiSession()
    faux.setResponses([
      fauxAssistantMessage(fauxToolCall('tool_search', { query: 'web search' }, { id: 'find' }), {
        stopReason: 'toolUse',
      }),
      fauxAssistantMessage(fauxToolCall('web_search', { query: 'bun 1.4' }, { id: 'search' }), {
        stopReason: 'toolUse',
      }),
      fauxAssistantMessage('done'),
    ])

    await session.prompt('What is new in Bun 1.4?')

    expect(requests.map((request) => [request.url, request.source, request.apiKey])).toEqual([
      ['https://mcp.exa.ai/mcp', 'openwaggle', null],
    ])
    expect(toolResultDetails(session.messages, 'web_search')).toMatchObject({
      queryProviders: [{ query: 'bun 1.4', providers: ['exa'] }],
    })
  })
})

describe('Settings > Web search in an OpenWaggle Pi session', () => {
  it('uses a key saved after an earlier search on the next search, without a restart', async () => {
    const requests = exaRequests()
    await searchOnce('first')
    useWebSearchSettings({}, { exa: 'exa-key' })

    await searchOnce('second')

    expect(requests.map((request) => [request.url, request.apiKey])).toEqual([
      ['https://mcp.exa.ai/mcp', null],
      ['https://api.exa.ai/search', 'exa-key'],
    ])
  })

  it.each([
    ['HTTP 429', () => new Response('Too Many Requests', { status: 429 })],
    [
      'an HTTP 200 that says so',
      () => exaEvent({ content: [], _meta: { 'ai.exa/rateLimited': true } }),
    ],
  ])(
    'sends the agent to the browser preview when Exa, the only service checked, reaches its free limit with %s',
    async (_signal, reply) => {
      useWebSearchSettings({ order: EXA_ALONE })
      stubFetch(reply)

      const { messages } = await searchOnce('electricity price spain')

      const result = toolResult(messages, 'web_search')
      expect(result).toMatchObject({
        isError: false,
        details: { limitReached: [{ service: 'exa', name: 'Exa', free: true }] },
      })
      expect(resultText(result)).toContain('https://duckduckgo.com/?q=electricity%20price%20spain')
      expect(resultText(result)).toContain('Settings > Web search')
    },
  )

  // The one DuckDuckGo search of this file: the fork starts the next one 10 seconds later. A
  // refusal is the answer to expect if Exa closes its keyless endpoint, and it ended the search.
  it('searches with DuckDuckGo when Exa refuses a search without a key, with the settings a new user has', async () => {
    const requests: string[] = []
    stubFetch((url) => {
      requests.push(new URL(url).origin)
      return url.startsWith('https://mcp.exa.ai')
        ? new Response('Forbidden', { status: 403 })
        : duckDuckGoPage([{ title: 'Prices today', url: 'https://prices.example/spain' }])
    })

    const { messages } = await searchOnce('electricity price spain')

    const result = toolResult(messages, 'web_search')
    expect(requests).toEqual(['https://mcp.exa.ai', 'https://html.duckduckgo.com'])
    expect(result).toMatchObject({
      isError: false,
      details: {
        queryProviders: [{ providers: ['duckduckgo'] }],
        serviceNames: { duckduckgo: 'DuckDuckGo' },
      },
    })
    expect(resultText(result)).toContain('https://prices.example/spain')
    expect(resultText(result)).not.toContain('browser preview')
  })

  it('tries the next service in the user order when one reaches its limit, and names both', async () => {
    useWebSearchSettings(
      {
        order: [
          { service: 'exa', on: true },
          { service: 'brave', on: true },
        ],
      },
      { brave: 'brave-key' },
    )
    stubFetch((url) =>
      url.startsWith('https://mcp.exa.ai')
        ? new Response('Too Many Requests', { status: 429 })
        : Response.json({
            web: { results: [{ title: 'B', url: 'https://b.example', description: 'b' }] },
          }),
    )

    const { messages } = await searchOnce('electricity price spain')

    const result = toolResult(messages, 'web_search')
    expect(result).toMatchObject({
      details: {
        queryProviders: [{ providers: ['brave'], limitReached: ['exa'] }],
        serviceNames: { brave: 'Brave Search', exa: 'Exa' },
        limitReached: [{ service: 'exa', name: 'Exa', free: true }],
      },
    })
    expect(resultText(result)).not.toContain('duckduckgo.com')
  })
})

describe('Automatic web search and the Session model', () => {
  const GPT_MODEL = [{ id: 'gpt-5.5', contextWindow: 100_000, maxTokens: 10_000 }]

  it('searches with Exa when a GPT model runs on an OpenAI API key, so no search is billed to it', async () => {
    const requests = hostedSearchRequests()

    const { messages } = await searchOnce('bun 1.4', {
      models: GPT_MODEL,
      fauxIdentity: {
        provider: 'openai',
        api: 'openai-responses',
        baseUrl: 'https://api.openai.com/v1',
      },
    })

    expect(requests).toEqual(['https://mcp.exa.ai/mcp'])
    expect(toolResultDetails(messages, 'web_search')).toMatchObject({
      queryProviders: [{ query: 'bun 1.4', providers: ['exa'] }],
    })
  })

  it("searches with OpenAI's hosted search when the model runs on a ChatGPT sign-in", async () => {
    const requests = hostedSearchRequests()

    const { messages } = await searchOnce('bun 1.4', {
      models: GPT_MODEL,
      fauxIdentity: {
        provider: 'openai-codex',
        api: 'openai-codex-responses',
        baseUrl: 'https://chatgpt.com/backend-api',
      },
    })

    expect(requests).toEqual(['https://chatgpt.com/backend-api/codex/responses'])
    expect(toolResultDetails(messages, 'web_search')).toMatchObject({
      queryProviders: [{ query: 'bun 1.4', providers: ['openai'] }],
    })
  })
})
