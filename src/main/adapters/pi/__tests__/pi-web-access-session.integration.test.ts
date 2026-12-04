import { fauxAssistantMessage, fauxToolCall } from '@earendil-works/pi-ai'
import {
  DEFAULT_WEB_SEARCH_SETTINGS,
  type WebSearchSettings,
} from '@shared/types/web-search-settings'
import { afterEach, describe, expect, it, onTestFinished, vi } from 'vitest'
import { temporaryTestDirectory } from '../../../test-support/temporary-test-directory'
import { createPiProjectModelRuntime, createPiRuntimeServices } from '../pi-provider-catalog'
import { applyWebSearchSettings } from '../web-access/web-search-runtime'
import {
  cleanupOpenWagglePiSessions,
  createOpenWagglePiSession,
} from './openwaggle-pi-session.test-support'
import { writeProviderExtension } from './pi-provider-catalog.test-utils'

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
    'sends the agent to the browser preview when Exa reaches its free limit with %s',
    async (_signal, reply) => {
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

async function searchOnce(query: string) {
  const { session, faux } = await createOpenWagglePiSession()
  faux.setResponses([
    fauxAssistantMessage(fauxToolCall('tool_search', { query: 'web search' }, { id: 'find' }), {
      stopReason: 'toolUse',
    }),
    fauxAssistantMessage(fauxToolCall('web_search', { query }, { id: 'search' }), {
      stopReason: 'toolUse',
    }),
    fauxAssistantMessage('done'),
  ])
  await session.prompt(`Search for ${query}`)
  return { messages: session.messages }
}

function exaEvent(result: unknown) {
  return new Response(
    `event: message\ndata: ${JSON.stringify({ result, jsonrpc: '2.0', id: 1 })}\n`,
    {
      headers: { 'content-type': 'text/event-stream' },
    },
  )
}

function stubFetch(reply: (url: string) => Response) {
  vi.stubGlobal('fetch', async (input: string | URL | Request) =>
    reply(input instanceof Request ? input.url : String(input)),
  )
  onTestFinished(() => {
    vi.unstubAllGlobals()
  })
}

function resultText(result: unknown) {
  if (typeof result !== 'object' || result === null || !('content' in result)) return ''
  const content = result.content
  return Array.isArray(content)
    ? content
        .map((part: unknown) =>
          typeof part === 'object' && part !== null && 'text' in part ? String(part.text) : '',
        )
        .join('\n')
    : ''
}

const EXA_REPLY = `event: message\ndata: ${JSON.stringify({
  result: {
    content: [{ type: 'text', text: 'Title: Bun 1.4\nURL: https://bun.sh/blog\nText: released' }],
  },
  jsonrpc: '2.0',
  id: 1,
})}\n`

/** Answers every request as Exa's keyless MCP endpoint would, and records what was sent. */
function exaRequests() {
  const requests: { url: string; source: string | null; apiKey: string | null }[] = []
  vi.stubGlobal('fetch', async (input: string | URL | Request, init?: RequestInit) => {
    const headers = new Headers(init?.headers)
    const url = new URL(input instanceof Request ? input.url : String(input))
    requests.push({
      url: `${url.origin}${url.pathname}`,
      source: headers.get('x-exa-source'),
      apiKey: headers.get('x-api-key'),
    })
    if (url.origin === 'https://api.exa.ai') {
      return Response.json({
        results: [{ title: 'Bun 1.4', url: 'https://bun.sh/blog', highlights: ['released'] }],
      })
    }
    return new Response(EXA_REPLY, { headers: { 'content-type': 'text/event-stream' } })
  })
  onTestFinished(() => {
    vi.unstubAllGlobals()
  })
  return requests
}

/** The `details` of the first result of `toolName` in a session's messages. */
function toolResultDetails(messages: readonly unknown[], toolName: string) {
  const result = toolResult(messages, toolName)
  return typeof result === 'object' && result !== null && 'details' in result
    ? result.details
    : undefined
}

/** The first result of `toolName` in a session's messages. */
function toolResult(messages: readonly unknown[], toolName: string) {
  return messages.find(
    (message) =>
      typeof message === 'object' &&
      message !== null &&
      'role' in message &&
      message.role === 'toolResult' &&
      'toolName' in message &&
      message.toolName === toolName,
  )
}
