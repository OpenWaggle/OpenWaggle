import { afterEach, describe, expect, it } from 'vitest'
import { cleanupOpenWagglePiSessions } from './openwaggle-pi-session.test-support'
import { resultText, searchOnce, stubFetch, toolResult } from './pi-web-access-session.test-support'

afterEach(async () => {
  await cleanupOpenWagglePiSessions()
})

// In its own file: the fork starts one DuckDuckGo search every 10 seconds in a process, so a second
// one beside pi-web-access-session.integration.test.ts would wait that long.
describe('web search with the settings a new user has', () => {
  it('sends the agent to the browser preview when Exa and DuckDuckGo are both at their limit', async () => {
    const requests: string[] = []
    stubFetch((url) => {
      requests.push(new URL(url).origin)
      return new Response('Too Many Requests', { status: 429 })
    })

    const { messages } = await searchOnce('electricity price spain')

    const result = toolResult(messages, 'web_search')
    expect(requests).toEqual(['https://mcp.exa.ai', 'https://html.duckduckgo.com'])
    expect(result).toMatchObject({
      isError: false,
      details: {
        limitReached: [
          { service: 'exa', name: 'Exa', free: true },
          { service: 'duckduckgo', name: 'DuckDuckGo', free: true },
        ],
      },
    })
    expect(resultText(result)).toContain(
      'Exa reached its free limit and DuckDuckGo reached its free limit',
    )
    expect(resultText(result)).toContain('https://duckduckgo.com/?q=electricity%20price%20spain')
    expect(resultText(result)).toContain('Settings > Web search')
  })
})
