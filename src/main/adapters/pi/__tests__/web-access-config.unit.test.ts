import {
  DEFAULT_WEB_SEARCH_SETTINGS,
  type WebSearchSettings,
} from '@shared/types/web-search-settings'
import { describe, expect, it } from 'vitest'
import { openWaggleWebSearchConfig } from '../web-access/web-access-config'

const FALLBACK_ON = ['quota', 'transient', 'network', 'invalid-response', 'unsupported']

function configFor(
  change: Partial<WebSearchSettings>,
  keys: Readonly<Record<string, string>> = {},
) {
  return openWaggleWebSearchConfig({
    settings: { ...DEFAULT_WEB_SEARCH_SETTINGS, ...change },
    keys,
  })
}

describe('openWaggleWebSearchConfig', () => {
  it('searches automatically with no key, OpenAI first on a ChatGPT sign-in, then Exa, then DuckDuckGo, and makes no other model call', () => {
    const config = openWaggleWebSearchConfig()

    expect(config).toMatchObject({
      webSearch: { allowedProviders: ['openai', 'exa', 'duckduckgo'] },
      searchRouting: {
        providers: ['openai', 'exa', 'duckduckgo'],
        useCurrentModel: true,
        currentModelSubscriptionOnly: true,
        fallbackOn: FALLBACK_ON,
        fallbackOnAnyFailureFrom: ['exa', 'duckduckgo'],
      },
      retrievalOnly: { allowSearchProviders: ['openai'], allowRoutes: [] },
      allowBrowserCookies: false,
      fetchRouting: { allowRemoteHostedProviders: false },
      githubClone: { enabled: true },
      pdf: { provider: 'unpdf' },
      youtube: { enabled: false },
      video: { enabled: false },
      commands: { curator: { enabled: false }, websearch: { enabled: false } },
    })
    expect(config).not.toHaveProperty('provider')
    expect(config).not.toHaveProperty('workflow')
    expect(config).not.toHaveProperty('exaApiKey')
  })

  it('tries the checked services in the user order, and OpenAI where the user put it once it has a key', () => {
    const order = [
      { service: 'brave', on: true },
      { service: 'exa', on: false },
      { service: 'openai', on: true },
    ]
    const config = configFor({ order }, { brave: 'b', openai: 'o' })

    expect(config).toMatchObject({
      webSearch: { allowedProviders: ['brave', 'openai'] },
      searchRouting: { providers: ['brave', 'openai'], useCurrentModel: false },
      retrievalOnly: { allowSearchProviders: ['openai'] },
      braveApiKey: 'b',
      openaiApiKey: 'o',
    })
    expect(config).not.toHaveProperty(['searchRouting', 'currentModelSubscriptionOnly'])
  })

  // A refusal from a service with a key ends the search, so the user can fix the key. One called
  // without a key leaves nothing to fix: Exa closing its keyless endpoint must not stop DuckDuckGo.
  it('moves on from any failure of a service it calls without a key, and from no other', () => {
    const order = [
      { service: 'brave', on: true },
      { service: 'exa', on: true },
      { service: 'duckduckgo', on: true },
    ]

    expect(configFor({ order }, { brave: 'b' }).searchRouting).toMatchObject({
      providers: ['openai', 'brave', 'exa', 'duckduckgo'],
      fallbackOnAnyFailureFrom: ['exa', 'duckduckgo'],
    })
    expect(configFor({ order }, { brave: 'b', exa: 'e' }).searchRouting).toMatchObject({
      fallbackOnAnyFailureFrom: ['duckduckgo'],
    })
    expect(
      configFor({ order: [{ service: 'brave', on: true }] }, { brave: 'b', exa: 'e' })
        .searchRouting,
    ).not.toHaveProperty('fallbackOnAnyFailureFrom')
  })

  it('gives a free service the user picked no route, so its failure ends the search', () => {
    const config = configFor({ service: 'exa' })

    expect(config).toMatchObject({ provider: 'exa', webSearch: { allowedProviders: ['exa'] } })
    expect(config).not.toHaveProperty('searchRouting')
  })

  it('sends every search to OpenAI when the user picks it, with any OpenAI sign-in or key', () => {
    const config = configFor({ service: 'openai' }, { openai: 'o' })

    expect(config).toMatchObject({
      provider: 'openai',
      webSearch: { allowedProviders: ['openai'] },
      retrievalOnly: { allowSearchProviders: ['openai'] },
      openaiApiKey: 'o',
    })
    expect(config).not.toHaveProperty('searchRouting')
  })

  it('sends every search to a chosen service alone, and lets a model service through only when chosen', () => {
    const config = configFor({ service: 'gemini' }, { gemini: 'g' })

    expect(config).toMatchObject({
      provider: 'gemini',
      webSearch: { allowedProviders: ['gemini'] },
      retrievalOnly: { allowSearchProviders: ['gemini'] },
      geminiApiKey: 'g',
    })
    expect(config).not.toHaveProperty('searchRouting')
  })

  it('reads a chosen service that lost its key as Automatic', () => {
    expect(configFor({ service: 'brave' })).toMatchObject({
      searchRouting: { providers: ['openai', 'exa', 'duckduckgo'] },
    })
  })

  it('maps each Advanced control to the fork setting behind it, and no further', () => {
    const config = configFor(
      {
        hostedReaders: true,
        githubClone: false,
        browserSignIn: true,
        summaries: true,
        pdf: 'gemini',
      },
      { gemini: 'g' },
    )

    expect(config).toMatchObject({
      fetchRouting: { allowRemoteHostedProviders: true },
      githubClone: { enabled: false },
      allowBrowserCookies: true,
      workflow: 'auto-summary',
      pdf: { provider: 'gemini' },
      youtube: { enabled: true },
      video: { enabled: true },
      retrievalOnly: { allowRoutes: ['summary', 'video', 'pdf'] },
    })
  })

  it('analyses video only when Gemini can answer, and reads PDFs here when the chosen reader has no key', () => {
    expect(configFor({ video: true, pdf: 'datalab' })).toMatchObject({
      youtube: { enabled: false },
      pdf: { provider: 'unpdf' },
      retrievalOnly: { allowRoutes: [] },
    })
    expect(
      configFor({ video: false, pdf: 'datalab' }, { gemini: 'g', datalab: 'd' }),
    ).toMatchObject({
      youtube: { enabled: false },
      pdf: { provider: 'datalab' },
      datalabApiKey: 'd',
      retrievalOnly: { allowRoutes: [] },
    })
  })

  it('describes the user own service as a plain search address', () => {
    const config = configFor({
      order: [{ service: 'custom-mine', on: true }],
      customServices: [{ id: 'custom-mine', name: 'Mine', url: 'https://search.example.com/api' }],
    })

    expect(config).toMatchObject({
      searchRouting: { providers: ['openai', 'custom-mine'] },
      customSearchProviders: {
        'custom-mine': {
          url: 'https://search.example.com/api',
          query: { q: '{query}', count: '{count}' },
          results: 'results',
          fields: { title: 'title', url: 'url', snippet: 'snippet' },
        },
      },
    })
  })

  it('passes a key as a literal, even one the fork would read as a variable or a command', () => {
    const order = [
      { service: 'exa', on: true },
      { service: 'brave', on: true },
      { service: 'tavily', on: true },
    ]
    const config = configFor({ order }, { exa: 'exa-123', brave: '$BRAVE', tavily: '!op read x' })

    expect(config).toMatchObject({
      exaApiKey: 'exa-123',
      braveApiKey: '$$BRAVE',
      tavilyApiKey: '$!op read x',
    })
  })
})
