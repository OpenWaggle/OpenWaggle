import { DEFAULT_SETTINGS } from '@shared/types/settings'
import { DEFAULT_WEB_SEARCH_SETTINGS } from '@shared/types/web-search-settings'
import { Effect } from 'effect'
import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  applyWebSearchSettings,
  refreshWebSearchRuntime,
  webSearchRuntime,
} from '../web-access/web-search-runtime'

afterEach(() => {
  applyWebSearchSettings({ settings: DEFAULT_WEB_SEARCH_SETTINGS, keys: {}, browserPreview: true })
})

function settingsService(change: Partial<typeof DEFAULT_SETTINGS>) {
  return { get: () => Effect.succeed({ ...DEFAULT_SETTINGS, ...change }) }
}

describe('the web search a Run gets', () => {
  it('is on with the default settings until a Run reads Settings', () => {
    expect(webSearchRuntime()).toMatchObject({ enabled: true, browserPreview: true })
    expect(webSearchRuntime().config).toMatchObject({
      searchRouting: { providers: ['openai', 'exa', 'duckduckgo'] },
    })
    expect([...webSearchRuntime().keyless]).toEqual(['exa', 'duckduckgo'])
  })

  it('takes the settings and saved keys a Run read, and says which services search without a key', async () => {
    const keys = { keys: vi.fn(async () => ({ brave: 'brave-key' })) }
    const webSearch = {
      ...DEFAULT_WEB_SEARCH_SETTINGS,
      order: [
        { service: 'exa', on: true },
        { service: 'brave', on: true },
      ],
    }

    await Effect.runPromise(
      refreshWebSearchRuntime(
        settingsService({ webSearch, enableAgentBrowserAccess: false }),
        keys,
      ),
    )

    expect(webSearchRuntime()).toMatchObject({
      enabled: true,
      browserPreview: false,
      config: {
        braveApiKey: 'brave-key',
        searchRouting: { providers: ['openai', 'exa', 'brave'] },
      },
    })
    expect([...webSearchRuntime().keyless]).toEqual(['exa'])
  })

  it('reads no key when web search is off', async () => {
    const keys = { keys: vi.fn(async () => ({})) }

    await Effect.runPromise(
      refreshWebSearchRuntime(
        settingsService({ webSearch: { ...DEFAULT_WEB_SEARCH_SETTINGS, enabled: false } }),
        keys,
      ),
    )

    expect(webSearchRuntime().enabled).toBe(false)
    expect(keys.keys).not.toHaveBeenCalled()
  })

  it('still starts the Run, without keys, when the keychain cannot be read', async () => {
    const keys = { keys: vi.fn(async () => Promise.reject(new Error('keychain locked'))) }

    await Effect.runPromise(refreshWebSearchRuntime(settingsService({}), keys))

    expect(webSearchRuntime()).toMatchObject({ enabled: true })
    expect(webSearchRuntime().config).not.toHaveProperty('exaApiKey')
  })

  // Review of PR #580: a failed read dropped every key for every Session.
  it('keeps the keys it read last when the keys cannot be read', async () => {
    await Effect.runPromise(
      refreshWebSearchRuntime(settingsService({}), { keys: async () => ({ exa: 'exa-key' }) }),
    )

    await Effect.runPromise(
      refreshWebSearchRuntime(settingsService({}), {
        keys: async () => Promise.reject(new Error('keys file unreadable')),
      }),
    )

    expect(webSearchRuntime().config).toMatchObject({ exaApiKey: 'exa-key' })
  })
})
