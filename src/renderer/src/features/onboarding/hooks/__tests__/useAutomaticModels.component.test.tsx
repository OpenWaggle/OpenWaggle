import { SupportedModelId } from '@shared/types/brand'
import type { ProviderInfo } from '@shared/types/llm'
import { DEFAULT_SETTINGS } from '@shared/types/settings'
import { act, renderHook, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { catalogProvider, ENV_ANTHROPIC, NOT_CONNECTED } from '@/test-utils/first-run-fixtures'

const { apiMock, windowRole, chunkLoads } = vi.hoisted(() => ({
  apiMock: { setEnabledModels: vi.fn() },
  windowRole: { popOut: false },
  /** Each chunk load waits for `gate`, then fails once with `failNext`; `settled` counts the ends. */
  chunkLoads: { gate: Promise.resolve(), failNext: false, count: 0, settled: 0 },
}))

vi.mock('@/shared/lib/ipc', async () => ({
  api: (await import('@/test-utils/preload-api')).preloadApi(apiMock),
}))
// The rule alone, not the whole chunk: the dialog's imports (Settings, the diff viewer) make a cold
// transform slower than waitFor's timeout.
vi.mock('../../components/load-first-run-chunk', () => {
  return {
    loadFirstRunChunk: async () => {
      chunkLoads.count += 1
      try {
        await chunkLoads.gate
        if (chunkLoads.failNext) {
          chunkLoads.failNext = false
          throw new Error('Failed to fetch dynamically imported module')
        }
        return await import('../../lib/automatic-models')
      } finally {
        chunkLoads.settled += 1
      }
    },
  }
})
vi.mock('@/shared/lib/window-role', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/shared/lib/window-role')>()),
  isPopOutWindow: () => windowRole.popOut,
}))

import { useProviderStore } from '@/features/providers/state'
import { usePreferencesStore } from '@/features/settings'
import { useFirstRunStore } from '../../state/first-run-store'
import { automaticModels } from '../../lib/first-run-model'
import { mayNeedAutomaticModels, useAutomaticModels } from '../useAutomaticModels'

function showCatalog(providerModels: readonly ProviderInfo[], catalogHydrated = true) {
  act(() => {
    useProviderStore.setState({
      providerModels: [...providerModels],
      baseProviderModels: [...providerModels],
      isLoading: false,
      catalogHydrated,
    })
  })
}

function enabledModels() {
  return usePreferencesStore.getState().settings.enabledModels
}

/*
 * The path the first-run dialog never sees: the person skips it, then connects a provider in
 * Settings › Connections (or Pi finds a key, or the `pi` CLI signs in). The app root turns on
 * Pi's default so the composer has a model to send with.
 */
describe('useAutomaticModels', () => {
  afterEach(() => {
    vi.unstubAllGlobals()
  })

  beforeEach(() => {
    vi.clearAllMocks()
    windowRole.popOut = false
    Object.assign(chunkLoads, { gate: Promise.resolve(), failNext: false, count: 0, settled: 0 })
    apiMock.setEnabledModels.mockResolvedValue(undefined)
    useFirstRunStore.setState({ status: 'done', autoEnabledProviders: [] })
    usePreferencesStore.setState({
      isLoaded: true,
      settings: { ...DEFAULT_SETTINGS, enabledModels: [] },
    })
    showCatalog(NOT_CONNECTED)
  })

  it("turns on Pi's default when a provider connects after the dialog was skipped", async () => {
    renderHook(() => useAutomaticModels())
    expect(apiMock.setEnabledModels).not.toHaveBeenCalled()

    showCatalog([ENV_ANTHROPIC])

    await waitFor(() => expect(enabledModels()).toEqual(['anthropic/claude-opus-5-5']))
    await waitFor(() =>
      expect(useFirstRunStore.getState().autoEnabledProviders).toEqual(['anthropic']),
    )
  })

  it('never turns a provider on again once the person turned its models off', async () => {
    useFirstRunStore.setState({ autoEnabledProviders: ['anthropic'] })
    renderHook(() => useAutomaticModels())

    showCatalog([ENV_ANTHROPIC])

    await act(() => Promise.resolve())
    expect(apiMock.setEnabledModels).not.toHaveBeenCalled()
  })

  it('leaves the enabled models alone while one can run', async () => {
    usePreferencesStore.setState({
      settings: {
        ...usePreferencesStore.getState().settings,
        enabledModels: [SupportedModelId('anthropic/claude-sonnet-5-5')],
      },
    })
    renderHook(() => useAutomaticModels())

    showCatalog([ENV_ANTHROPIC])

    await act(() => Promise.resolve())
    expect(apiMock.setEnabledModels).not.toHaveBeenCalled()
  })

  it('waits for the catalog, and does nothing in a pop-out window', async () => {
    showCatalog([ENV_ANTHROPIC], false)
    const { rerender } = renderHook(() => useAutomaticModels())
    await act(() => Promise.resolve())
    expect(apiMock.setEnabledModels).not.toHaveBeenCalled()

    windowRole.popOut = true
    showCatalog([ENV_ANTHROPIC])
    rerender()
    await act(() => Promise.resolve())
    expect(apiMock.setEnabledModels).not.toHaveBeenCalled()
  })

  it('tries a failed write once per window, then again in the next one', async () => {
    apiMock.setEnabledModels.mockRejectedValueOnce(new Error('settings are read-only'))
    showCatalog([ENV_ANTHROPIC])
    const first = renderHook(() => useAutomaticModels())
    await waitFor(() => expect(apiMock.setEnabledModels).toHaveBeenCalledOnce())
    first.rerender()
    await act(() => Promise.resolve())
    expect(apiMock.setEnabledModels).toHaveBeenCalledOnce()
    first.unmount()

    renderHook(() => useAutomaticModels())

    await waitFor(() => expect(enabledModels()).toEqual(['anthropic/claude-opus-5-5']))
  })

  it('writes once when the stores change again before the rule has loaded', async () => {
    let openGate = () => {}
    chunkLoads.gate = new Promise((resolve) => (openGate = resolve))
    renderHook(() => useAutomaticModels())
    showCatalog([ENV_ANTHROPIC])
    showCatalog([ENV_ANTHROPIC])
    expect(chunkLoads.count).toBe(2)

    await act(async () => openGate())

    await waitFor(() => expect(enabledModels()).toEqual(['anthropic/claude-opus-5-5']))
    expect(apiMock.setEnabledModels).toHaveBeenCalledOnce()
  })

  it('writes nothing when the window stops watching before the rule has loaded', async () => {
    let openGate = () => {}
    chunkLoads.gate = new Promise((resolve) => (openGate = resolve))
    const { unmount } = renderHook(() => useAutomaticModels())
    showCatalog([ENV_ANTHROPIC])
    expect(chunkLoads.count).toBe(1)
    unmount()

    await act(async () => openGate())

    // The chunk has loaded, so only the stopped watcher keeps the write from happening.
    await waitFor(() => expect(chunkLoads.settled).toBe(1))
    await act(() => Promise.resolve())
    expect(apiMock.setEnabledModels).not.toHaveBeenCalled()
  })

  it('reports a failed chunk load and loads it again on the next change', async () => {
    const reported = vi.fn()
    vi.stubGlobal('reportError', reported)
    chunkLoads.failNext = true
    renderHook(() => useAutomaticModels())
    showCatalog([ENV_ANTHROPIC])
    await waitFor(() => expect(reported).toHaveBeenCalledOnce())
    expect(apiMock.setEnabledModels).not.toHaveBeenCalled()

    showCatalog([ENV_ANTHROPIC])

    await waitFor(() => expect(enabledModels()).toEqual(['anthropic/claude-opus-5-5']))
  })
})

describe('mayNeedAutomaticModels', () => {
  // The first load runs only this check and loads the rule's chunk when it passes, so it must pass
  // whenever the rule has work: a miss would leave a connected install with no model on.
  const openai = catalogProvider({ provider: 'openai', source: 'api-key', models: ['gpt-6'] })
  const unavailable = {
    ...openai,
    models: openai.models.map((model) => ({ ...model, available: false })),
  }
  const xai = catalogProvider({ provider: 'xai', source: 'api-key', models: ['grok-5'] })
  const routed = { ...xai, models: xai.models.map((model) => ({ ...model, virtual: true })) }
  const catalogs = [[], [ENV_ANTHROPIC], [ENV_ANTHROPIC, unavailable, routed], NOT_CONNECTED]
  const enabledLists = [[], ['anthropic/claude-opus-5-5'], ['openai/gpt-6'], ['xai/grok-5']]
  const doneLists = [[], ['anthropic'], ['anthropic', 'xai']]

  it('passes whenever the rule would turn a model on', () => {
    let ruleHadWork = 0
    for (const providers of catalogs) {
      for (const enabled of enabledLists) {
        for (const done of doneLists) {
          if (automaticModels(providers, enabled, done) === null) continue
          ruleHadWork += 1
          expect(mayNeedAutomaticModels(providers, enabled, done)).toBe(true)
        }
      }
    }
    expect(ruleHadWork).toBeGreaterThan(3)
  })

  it('fails once a model that can run is on, or every connected provider is done', () => {
    expect(mayNeedAutomaticModels([ENV_ANTHROPIC], ['anthropic/claude-opus-5-5'], [])).toBe(false)
    expect(mayNeedAutomaticModels([ENV_ANTHROPIC], [], ['anthropic'])).toBe(false)
    expect(mayNeedAutomaticModels(NOT_CONNECTED, [], [])).toBe(false)
  })
})
