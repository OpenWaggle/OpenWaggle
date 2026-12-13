import { describe, expect, it } from 'vitest'
import {
  automaticOrder,
  resolveWebSearchSettings,
  searchServicesInUse,
  WEB_SEARCH_SERVICES,
  webSearchServiceUsable,
} from '../web-search'
import { DEFAULT_WEB_SEARCH_SETTINGS } from '../web-search-settings'

const noKeys = new Set<string>()

describe('Web search settings', () => {
  it('start on, with Automatic trying Exa then DuckDuckGo, PDFs read here, GitHub cloning and video on, and the rest off', () => {
    expect(resolveWebSearchSettings(undefined)).toEqual(DEFAULT_WEB_SEARCH_SETTINGS)
    expect(DEFAULT_WEB_SEARCH_SETTINGS).toMatchObject({
      enabled: true,
      service: 'auto',
      order: [
        { service: 'exa', on: true },
        { service: 'duckduckgo', on: true },
      ],
      pdf: 'local',
      hostedReaders: false,
      githubClone: true,
      video: true,
      browserSignIn: false,
      summaries: false,
      customServices: [],
    })
  })

  it('drop the services this build does not know, repeated order entries and plain-HTTP services', () => {
    const settings = resolveWebSearchSettings({
      ...DEFAULT_WEB_SEARCH_SETTINGS,
      enabled: false,
      service: 'brave',
      order: [
        { service: 'brave', on: true },
        { service: 'not-a-service', on: true },
        { service: 'brave', on: false },
      ],
      summaries: true,
      customServices: [
        { id: 'custom-mine', name: 'Mine', url: 'https://search.example.com/api' },
        { id: 'custom-http', name: 'Plain', url: 'http://search.example.com/api' },
        { id: 'mine', name: 'No prefix', url: 'https://search.example.com/api' },
      ],
    })

    expect(settings).toMatchObject({
      enabled: false,
      service: 'brave',
      order: [{ service: 'brave', on: true }],
      summaries: true,
      customServices: [{ id: 'custom-mine', name: 'Mine', url: 'https://search.example.com/api' }],
    })
  })

  it('read an unknown service as Automatic', () => {
    const settings = { ...DEFAULT_WEB_SEARCH_SETTINGS, service: 'nowhere' }

    expect(resolveWebSearchSettings(settings).service).toBe('auto')
  })
})

describe('Search services', () => {
  it('list the two Automatic starts with, then OpenAI, Brave Search, Tavily and Perplexity, and the rest behind more', () => {
    expect(WEB_SEARCH_SERVICES.filter((service) => !service.more).map(({ name }) => name)).toEqual([
      'Exa',
      'DuckDuckGo',
      'OpenAI',
      'Brave Search',
      'Tavily',
      'Perplexity',
    ])
    expect(WEB_SEARCH_SERVICES.filter((service) => service.more).map(({ id }) => id)).toEqual(
      expect.arrayContaining(['gemini', 'kagi', 'jina', 'parallel', 'anysearch']),
    )
  })

  it('need a key before they can be chosen, unless they are free', () => {
    const settings = DEFAULT_WEB_SEARCH_SETTINGS
    expect(webSearchServiceUsable('exa', noKeys, settings)).toBe(true)
    expect(webSearchServiceUsable('duckduckgo', noKeys, settings)).toBe(true)
    expect(webSearchServiceUsable('brave', noKeys, settings)).toBe(false)
    expect(webSearchServiceUsable('brave', new Set(['brave']), settings)).toBe(true)
    expect(webSearchServiceUsable('auto', noKeys, settings)).toBe(true)
  })
})

describe('Order for Automatic', () => {
  it('tries Exa, then DuckDuckGo, by default and lists the other free services unchecked', () => {
    expect(automaticOrder(DEFAULT_WEB_SEARCH_SETTINGS, noKeys)).toEqual([
      { service: 'exa', on: true },
      { service: 'duckduckgo', on: true },
      { service: 'anysearch', on: false },
      { service: 'keenable', on: false },
    ])
    expect(searchServicesInUse(DEFAULT_WEB_SEARCH_SETTINGS, noKeys)).toEqual(['exa', 'duckduckgo'])
  })

  it('leaves DuckDuckGo out once the user unchecks it', () => {
    const settings = {
      ...DEFAULT_WEB_SEARCH_SETTINGS,
      order: [
        { service: 'exa', on: true },
        { service: 'duckduckgo', on: false },
      ],
    }

    expect(searchServicesInUse(settings, noKeys)).toEqual(['exa'])
  })

  it('adds a service once it has a key, drops it when the key goes, and keeps where the user put it', () => {
    const settings = {
      ...DEFAULT_WEB_SEARCH_SETTINGS,
      order: [
        { service: 'tavily', on: false },
        { service: 'exa', on: true },
      ],
    }

    expect(automaticOrder(settings, new Set(['brave', 'tavily'])).slice(0, 3)).toEqual([
      { service: 'tavily', on: false },
      { service: 'exa', on: true },
      { service: 'brave', on: true },
    ])
    expect(automaticOrder(settings, noKeys)[0]).toEqual({ service: 'exa', on: true })
  })

  // DuckDuckGo allows few searches, so a key the user added would otherwise wait behind it.
  it('puts a service that gets a key, or the user own, ahead of the no-key services the order ends with', () => {
    const custom = { id: 'custom-mine', name: 'Mine', url: 'https://search.example.com/api' }
    const settings = { ...DEFAULT_WEB_SEARCH_SETTINGS, customServices: [custom] }

    expect(automaticOrder(settings, new Set(['brave']))).toEqual([
      { service: 'exa', on: true },
      { service: 'brave', on: true },
      { service: 'custom-mine', on: true },
      { service: 'duckduckgo', on: true },
      { service: 'anysearch', on: false },
      { service: 'keenable', on: false },
    ])
  })

  it.each([
    [
      'nothing stored',
      [],
      [],
      [
        ['exa', true],
        ['duckduckgo', false],
      ],
    ],
    [
      'nothing stored and a key',
      [],
      ['brave'],
      [
        ['brave', true],
        ['exa', false],
      ],
    ],
    [
      'DuckDuckGo unchecked',
      [
        ['exa', true],
        ['duckduckgo', false],
      ],
      ['brave'],
      [
        ['exa', true],
        ['brave', true],
        ['duckduckgo', false],
      ],
    ],
    [
      'two no-key services at the end',
      [
        ['exa', true],
        ['anysearch', true],
        ['duckduckgo', true],
      ],
      ['brave'],
      [
        ['exa', true],
        ['brave', true],
        ['anysearch', true],
        ['duckduckgo', true],
      ],
    ],
    [
      'a no-key service the user put first',
      [
        ['anysearch', true],
        ['exa', true],
        ['duckduckgo', true],
      ],
      ['brave'],
      [
        ['anysearch', true],
        ['exa', true],
        ['brave', true],
        ['duckduckgo', true],
      ],
    ],
  ] satisfies readonly (readonly [
    string,
    readonly (readonly [string, boolean])[],
    readonly string[],
    readonly (readonly [string, boolean])[],
  ])[])('starts, with %s, with the services in this order', (_name, stored, keyed, expected) => {
    const settings = {
      ...DEFAULT_WEB_SEARCH_SETTINGS,
      order: stored.map(([service, on]) => ({ service, on })),
    }

    expect(automaticOrder(settings, new Set(keyed)).slice(0, expected.length)).toEqual(
      expected.map(([service, on]) => ({ service, on })),
    )
  })

  it('adds a service with a key at the end when the user moved the no-key services up', () => {
    const settings = {
      ...DEFAULT_WEB_SEARCH_SETTINGS,
      order: [
        { service: 'duckduckgo', on: true },
        { service: 'exa', on: true },
      ],
    }

    expect(automaticOrder(settings, new Set(['brave'])).slice(0, 3)).toEqual([
      { service: 'duckduckgo', on: true },
      { service: 'exa', on: true },
      { service: 'brave', on: true },
    ])
  })

  it('always tries one service: the first is checked again when none is', () => {
    const settings = {
      ...DEFAULT_WEB_SEARCH_SETTINGS,
      order: [
        { service: 'brave', on: true },
        { service: 'exa', on: false },
      ],
    }

    expect(automaticOrder(settings, noKeys)[0]).toEqual({ service: 'exa', on: true })
  })

  it('tries the user own services too', () => {
    const settings = {
      ...DEFAULT_WEB_SEARCH_SETTINGS,
      customServices: [{ id: 'custom-mine', name: 'Mine', url: 'https://search.example.com/api' }],
    }

    expect(automaticOrder(settings, noKeys)).toContainEqual({ service: 'custom-mine', on: true })
  })
})

describe('The services a search uses', () => {
  it('are the checked ones in order under Automatic', () => {
    const settings = {
      ...DEFAULT_WEB_SEARCH_SETTINGS,
      order: [
        { service: 'brave', on: true },
        { service: 'exa', on: true },
      ],
    }
    expect(searchServicesInUse(settings, new Set(['brave']))).toEqual(['brave', 'exa'])
  })

  it('are the one chosen service, or Automatic when that service lost its key', () => {
    const chosen = { ...DEFAULT_WEB_SEARCH_SETTINGS, service: 'brave' }
    expect(searchServicesInUse(chosen, new Set(['brave']))).toEqual(['brave'])
    expect(searchServicesInUse(chosen, noKeys)).toEqual(['exa', 'duckduckgo'])
  })
})
