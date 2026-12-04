import { DEFAULT_SETTINGS } from '@shared/types/settings'
import { DEFAULT_WEB_SEARCH_SETTINGS } from '@shared/types/web-search-settings'
import { describe, expect, it } from 'vitest'
import { CURRENT_SETTINGS_KEYS, SETTINGS_KEY_WEB_SEARCH } from '../keys'
import { validatePersistedSettings } from '../persisted-validation'
import { collectSettingsPatchWrites } from '../persistence-plan'
import { buildNextSettingsSnapshot, buildSettingsSnapshot } from '../snapshot'

describe('web search settings', () => {
  it('is a current persisted key that starts with web search on (ADR 0076)', () => {
    expect(CURRENT_SETTINGS_KEYS).toContain(SETTINGS_KEY_WEB_SEARCH)
    expect(DEFAULT_SETTINGS.webSearch).toEqual(DEFAULT_WEB_SEARCH_SETTINGS)
    expect(buildSettingsSnapshot({}).settings.webSearch.enabled).toBe(true)
  })

  it('reads a saved choice', () => {
    const saved = { ...DEFAULT_WEB_SEARCH_SETTINGS, enabled: false, service: 'brave' }

    expect(buildSettingsSnapshot({ [SETTINGS_KEY_WEB_SEARCH]: saved }).settings.webSearch).toEqual(
      saved,
    )
  })

  it('reads a saved value that is not whole as the default', () => {
    const partial = { enabled: false, service: 'brave' }

    expect(
      buildSettingsSnapshot({ [SETTINGS_KEY_WEB_SEARCH]: partial }).settings.webSearch,
    ).toEqual(DEFAULT_WEB_SEARCH_SETTINGS)
  })

  it('drops from a saved value a service this build does not know', () => {
    const saved = {
      ...DEFAULT_WEB_SEARCH_SETTINGS,
      service: 'gone',
      order: [
        { service: 'gone', on: true },
        { service: 'exa', on: true },
      ],
    }

    expect(buildSettingsSnapshot({ [SETTINGS_KEY_WEB_SEARCH]: saved }).settings.webSearch).toEqual({
      ...DEFAULT_WEB_SEARCH_SETTINGS,
      order: [{ service: 'exa', on: true }],
    })
  })

  it('persists a change and nothing else', () => {
    const webSearch = { ...DEFAULT_WEB_SEARCH_SETTINGS, summaries: true }
    const next = buildNextSettingsSnapshot(DEFAULT_SETTINGS, { webSearch })

    expect(next.webSearch).toEqual(webSearch)
    expect(collectSettingsPatchWrites({ webSearch }, next)).toEqual([
      { key: SETTINGS_KEY_WEB_SEARCH, value: webSearch },
    ])
  })

  it('keeps the current value when a patch does not touch it', () => {
    const current = {
      ...DEFAULT_SETTINGS,
      webSearch: { ...DEFAULT_WEB_SEARCH_SETTINGS, enabled: false },
    }
    const next = buildNextSettingsSnapshot(current, { diffWrapLines: true })

    expect(next.webSearch.enabled).toBe(false)
    expect(collectSettingsPatchWrites({ diffWrapLines: true }, next)).not.toContainEqual(
      expect.objectContaining({ key: SETTINGS_KEY_WEB_SEARCH }),
    )
  })

  it('rejects a present value that is not web search settings instead of turning it back on', () => {
    expect(() => validatePersistedSettings({ [SETTINGS_KEY_WEB_SEARCH]: 'off' })).toThrow(
      /webSearch/u,
    )
  })
})
