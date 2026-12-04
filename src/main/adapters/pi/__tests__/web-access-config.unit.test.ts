import { describe, expect, it } from 'vitest'
import { openWaggleWebSearchConfig } from '../web-access/web-access-config'

describe('openWaggleWebSearchConfig', () => {
  it('searches automatically with no key, and turns off every model call but OpenAI search', () => {
    expect(openWaggleWebSearchConfig()).toMatchObject({
      provider: 'auto',
      webSearch: { allowedProviders: ['openai', 'exa'] },
      retrievalOnly: { allowSearchProviders: ['openai'] },
      allowBrowserCookies: false,
      fetchRouting: { allowRemoteHostedProviders: false },
      commands: { curator: { enabled: false }, websearch: { enabled: false } },
    })
    expect(Object.keys(openWaggleWebSearchConfig())).not.toContain('exaApiKey')
  })

  it('passes a key as a literal, even one the fork would read as a variable or a command', () => {
    const config = openWaggleWebSearchConfig({
      keys: { exaApiKey: 'exa-123', braveApiKey: '$BRAVE', tavilyApiKey: '!op read x' },
    })

    expect(config).toMatchObject({
      exaApiKey: 'exa-123',
      braveApiKey: '$$BRAVE',
      tavilyApiKey: '$!op read x',
    })
  })
})
