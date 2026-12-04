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
  it('start on, with Automatic, PDFs read here, GitHub cloning and video on, and the rest off', () => {
    expect(resolveWebSearchSettings(undefined)).toEqual(DEFAULT_WEB_SEARCH_SETTINGS)
    expect(DEFAULT_WEB_SEARCH_SETTINGS).toMatchObject({
      enabled: true,
      service: 'auto',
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
  it('list Exa, OpenAI, Brave Search, Tavily and Perplexity first, and the rest behind more', () => {
    expect(WEB_SEARCH_SERVICES.filter((service) => !service.more).map(({ name }) => name)).toEqual([
      'Exa',
      'OpenAI',
      'Brave Search',
      'Tavily',
      'Perplexity',
    ])
    expect(WEB_SEARCH_SERVICES.filter((service) => service.more).map(({ id }) => id)).toEqual(
      expect.arrayContaining(['gemini', 'kagi', 'jina', 'parallel', 'duckduckgo']),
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
  it('tries Exa alone by default and lists the other free services unchecked', () => {
    expect(automaticOrder(DEFAULT_WEB_SEARCH_SETTINGS, noKeys)).toEqual([
      { service: 'exa', on: true },
      { service: 'duckduckgo', on: false },
      { service: 'anysearch', on: false },
      { service: 'keenable', on: false },
    ])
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
    expect(searchServicesInUse(chosen, noKeys)).toEqual(['exa'])
  })
})
