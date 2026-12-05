import { describe, expect, it } from 'vitest'
import { createSearchLimitFallback } from '../web-access/web-search-limit'

const limitedResult = {
  content: [
    { type: 'text' as const, text: 'Error: Exa rate limit. Add "exaApiKey" to web-search.json' },
  ],
  details: {
    queryCount: 1,
    successfulQueries: 0,
    queryProviders: [{ query: 'electricity price spain', providers: [], limitReached: ['exa'] }],
  },
  isError: true,
}

const runtime = { keyless: new Set(['exa']), browserPreview: true, serviceNames: {} }

function text(result: { readonly content: readonly { readonly type: string; text?: string }[] }) {
  return result.content.map((part) => part.text ?? '').join('\n')
}

describe('a search with no service left', () => {
  it('sends the agent to the browser preview and asks it to tell the user once, pointing to Settings', () => {
    const fallback = createSearchLimitFallback(() => runtime)

    const first = fallback(limitedResult)
    const second = fallback(limitedResult)

    expect(text(first)).toContain('Exa reached its free limit')
    expect(text(first)).toContain('browser preview')
    expect(text(first)).toContain('preview_')
    expect(text(first)).toContain('https://duckduckgo.com/?q=electricity%20price%20spain')
    expect(text(first)).toContain('Settings > Web search')
    expect(text(first)).toMatch(/Tell the user once/u)
    expect(text(first)).not.toContain('web-search.json')
    expect(text(second)).not.toMatch(/Tell the user once/u)
    expect(text(second)).toMatch(/already told the user/u)
    expect(first.isError).toBeUndefined()
    expect(first.details).toMatchObject({
      limitReached: [{ service: 'exa', name: 'Exa', free: true }],
    })
  })

  it('names every service that reached its limit, as the default order does with Exa and DuckDuckGo', () => {
    const fallback = createSearchLimitFallback(() => ({
      ...runtime,
      keyless: new Set(['exa', 'duckduckgo']),
    }))

    const result = fallback({
      ...limitedResult,
      details: {
        ...limitedResult.details,
        queryProviders: [
          { query: 'electricity price spain', providers: [], limitReached: ['exa', 'duckduckgo'] },
        ],
      },
    })

    expect(text(result)).toContain(
      'Exa reached its free limit and DuckDuckGo reached its free limit, and no other search service is left to try.',
    )
    expect(text(result)).toContain('because Exa and DuckDuckGo reached their limit')
    expect(result.details).toMatchObject({
      limitReached: [
        { service: 'exa', name: 'Exa', free: true },
        { service: 'duckduckgo', name: 'DuckDuckGo', free: true },
      ],
    })
  })

  it('says limit, not free limit, for a service with a key, and suggests another service', () => {
    const fallback = createSearchLimitFallback(() => ({ ...runtime, keyless: new Set<string>() }))

    expect(text(fallback(limitedResult))).toMatch(/Exa reached its limit.*another service/su)
  })

  it('asks the agent to tell the user when the browser preview is off', () => {
    const fallback = createSearchLimitFallback(() => ({ ...runtime, browserPreview: false }))

    const result = fallback(limitedResult)

    expect(text(result)).not.toContain('preview_')
    expect(text(result)).toMatch(/browser preview is off/u)
    expect(text(result)).toContain('Settings > Web search')
  })

  it('keeps the results of the queries that found some, and adds the advice for the others', () => {
    const fallback = createSearchLimitFallback(() => runtime)
    const mixed = {
      content: [{ type: 'text' as const, text: '## Query: "a"\n\nresults' }],
      details: {
        queryCount: 2,
        successfulQueries: 1,
        queryProviders: [
          { query: 'a', providers: ['brave'] },
          { query: 'b', providers: [], limitReached: ['exa'] },
        ],
      },
    }

    const result = fallback(mixed)

    expect(text(result)).toContain('results')
    expect(text(result)).toContain('https://duckduckgo.com/?q=b')
    expect(text(result)).not.toContain('?q=a')
  })

  it('names the service at its limit when the next one answered, and gives no advice', () => {
    const fallback = createSearchLimitFallback(() => runtime)
    const handedOn = {
      content: [{ type: 'text' as const, text: 'results' }],
      details: {
        successfulQueries: 1,
        queryProviders: [{ query: 'a', providers: ['brave'], limitReached: ['exa'] }],
      },
    }

    const result = fallback(handedOn)

    expect(result.content).toEqual(handedOn.content)
    expect(result.details).toMatchObject({
      limitReached: [{ service: 'exa', name: 'Exa', free: true }],
    })
  })

  it('treats a chosen service at its limit as no service left', () => {
    const fallback = createSearchLimitFallback(() => runtime)
    const chosen = {
      content: [{ type: 'text' as const, text: 'Error: rate limit' }],
      details: {
        successfulQueries: 0,
        queryProviders: [{ query: 'a', providers: ['exa'], limitReached: ['exa'] }],
      },
      isError: true,
    }

    expect(text(fallback(chosen))).toContain('https://duckduckgo.com/?q=a')
  })

  it('only names the services of a search that found no limit, your own services included', () => {
    const fallback = createSearchLimitFallback(() => ({
      ...runtime,
      serviceNames: { 'custom-intranet': 'Intranet' },
    }))
    const answered = {
      content: [{ type: 'text' as const, text: 'results' }],
      details: {
        queryProviders: [
          { query: 'a', providers: ['exa'] },
          { query: 'b', providers: ['custom-intranet'] },
        ],
      },
    }

    const result = fallback(answered)

    expect(result.content).toBe(answered.content)
    expect(result.details).toEqual({
      ...answered.details,
      serviceNames: { exa: 'Exa', 'custom-intranet': 'Intranet' },
    })
  })

  it('leaves a result that is not a search alone', () => {
    const fallback = createSearchLimitFallback(() => runtime)
    const other = { content: [{ type: 'text' as const, text: 'x' }], details: { url: 'a' } }

    expect(fallback(other)).toBe(other)
  })
})
