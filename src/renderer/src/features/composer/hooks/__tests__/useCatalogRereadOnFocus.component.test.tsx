import { SupportedModelId } from '@shared/types/brand'
import type { ProviderInfo } from '@shared/types/llm'
import { DEFAULT_SETTINGS, type Settings } from '@shared/types/settings'
import { act, renderHook, waitFor } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { useProviderStore } from '@/features/providers/state'
import { usePreferencesStore } from '@/features/settings/state'

/* Only the preload is replaced: the preferences and provider stores are the real ones. */
const ipc = vi.hoisted(() => ({
  getProviderModels:
    vi.fn<(projectPath: string | null, scope: string) => Promise<ProviderInfo[]>>(),
}))

vi.mock('@/shared/lib/ipc', async () => ({
  api: (await import('@/test-utils/preload-api')).preloadApi({
    getProviderModels: ipc.getProviderModels,
  }),
}))

import { useCatalogRereadOnFocus } from '../useCatalogRereadOnFocus'

const MODEL = SupportedModelId('qa-quick/quick-model')
const PROJECT = '/projects/pop-out-project'
const SETTINGS: Settings = {
  ...DEFAULT_SETTINGS,
  projectPath: PROJECT,
  selectedModel: MODEL,
  enabledModels: [MODEL],
}

/** The `available` catalog: a provider Pi has not checked yet lists no models. */
function catalog(checked: boolean) {
  const group: ProviderInfo = {
    provider: 'qa-quick',
    displayName: 'qa-quick',
    auth: {
      configured: checked,
      source: checked ? 'environment-or-custom' : 'none',
      apiKeyConfigured: false,
      apiKeySource: checked ? 'environment-or-custom' : 'none',
      oauthConnected: false,
      supportsApiKey: true,
      supportsOAuth: false,
    },
    models: checked
      ? [
          {
            id: MODEL,
            modelId: 'quick-model',
            name: 'quick-model',
            provider: 'qa-quick',
            available: true,
            availableThinkingLevels: ['off', 'low'],
          },
        ]
      : [],
  }
  return [group]
}

function listedModels() {
  return useProviderStore
    .getState()
    .providerModels.flatMap((group) => group.models.map((m) => m.id))
}

function focusWindow() {
  act(() => {
    window.dispatchEvent(new Event('focus'))
  })
}

/** The window's first catalog read, as `useSettingsSetup` makes it. */
async function firstRead(read: () => void) {
  read()
  await act(() => useProviderStore.getState().loadProviderModels(SETTINGS))
}

/** Counts store writes and renders of a component reading the catalog, from now on. */
function watchCatalog() {
  let renders = 0
  renderHook(() => {
    renders += 1
    return useProviderStore((state) => state.providerModels)
  })
  const rendersBefore = renders
  const writes = vi.fn()
  const unsubscribe = useProviderStore.subscribe(writes)
  return {
    stop() {
      unsubscribe()
      return { writes: writes.mock.calls.length, renders: renders - rendersBefore }
    },
  }
}

beforeEach(() => {
  vi.clearAllMocks()
  useProviderStore.setState(useProviderStore.getInitialState())
  usePreferencesStore.setState({ settings: SETTINGS })
})

describe('reading the catalog again on focus', () => {
  // A window kept a stale or failed catalog, showing its model as a raw id with "Loading thinking
  // capabilities", until it was reloaded: nothing read the catalog again.
  it.each([
    ['lacks the model', () => ipc.getProviderModels.mockResolvedValueOnce(catalog(false))],
    ['failed', () => ipc.getProviderModels.mockRejectedValueOnce(new Error('Host unavailable'))],
  ])('recovers a catalog that %s when the window regains focus', async (_case, read) => {
    await firstRead(read)
    expect(listedModels()).toEqual([])
    ipc.getProviderModels.mockResolvedValue(catalog(true))
    renderHook(() => useCatalogRereadOnFocus(MODEL))

    focusWindow()

    await waitFor(() => expect(listedModels()).toEqual([MODEL]))
    expect(useProviderStore.getState().loadError).toBeNull()
    expect(ipc.getProviderModels).toHaveBeenLastCalledWith(PROJECT, 'available')
    // Recovered, the window stops listening.
    focusWindow()
    expect(ipc.getProviderModels).toHaveBeenCalledTimes(2)
  })

  // A focus read that misses the Host's cache builds a Pi runtime: a window whose catalog runs its
  // model never sends one, and so never writes the store or renders.
  it('does not read a catalog that runs the model', async () => {
    await firstRead(() => ipc.getProviderModels.mockResolvedValueOnce(catalog(true)))
    renderHook(() => useCatalogRereadOnFocus(MODEL))
    const watch = watchCatalog()

    for (let focus = 0; focus < 20; focus += 1) focusWindow()
    await act(async () => {})

    expect(ipc.getProviderModels).toHaveBeenCalledOnce()
    expect(watch.stop()).toEqual({ writes: 0, renders: 0 })
  })

  it.each([
    ['reads back the same catalog', () => ipc.getProviderModels.mockResolvedValue(catalog(false))],
    ['fails', () => ipc.getProviderModels.mockRejectedValue(new Error('Host unavailable'))],
  ])('changes nothing when a read %s', async (_case, secondRead) => {
    await firstRead(() => ipc.getProviderModels.mockResolvedValueOnce(catalog(false)))
    renderHook(() => useCatalogRereadOnFocus(MODEL))
    const watch = watchCatalog()
    secondRead()

    focusWindow()
    await waitFor(() => expect(ipc.getProviderModels).toHaveBeenCalledTimes(2))
    await act(async () => {})

    expect(watch.stop()).toEqual({ writes: 0, renders: 0 })
    expect(useProviderStore.getState().loadError).toBeNull()
  })

  it('shares one read between focus events that arrive while it runs', async () => {
    await firstRead(() => ipc.getProviderModels.mockResolvedValueOnce(catalog(false)))
    renderHook(() => useCatalogRereadOnFocus(MODEL))
    const second = Promise.withResolvers<ProviderInfo[]>()
    ipc.getProviderModels.mockReturnValueOnce(second.promise)

    focusWindow()
    focusWindow()
    focusWindow()
    await act(async () => second.resolve(catalog(true)))

    expect(ipc.getProviderModels).toHaveBeenCalledTimes(2)
    expect(listedModels()).toEqual([MODEL])
  })

  // A load that starts while the re-read runs read the catalog later: its result stays.
  it('keeps the result of a load that started while it read', async () => {
    await firstRead(() => ipc.getProviderModels.mockResolvedValueOnce(catalog(false)))
    renderHook(() => useCatalogRereadOnFocus(MODEL))
    const reread = Promise.withResolvers<ProviderInfo[]>()
    ipc.getProviderModels.mockReturnValueOnce(reread.promise)
    focusWindow()
    await waitFor(() => expect(ipc.getProviderModels).toHaveBeenCalledTimes(2))

    ipc.getProviderModels.mockResolvedValueOnce(catalog(true))
    await act(() => useProviderStore.getState().loadProviderModels(SETTINGS))
    await act(async () => reread.resolve(catalog(false)))

    expect(listedModels()).toEqual([MODEL])
  })

  // A load that runs (a changed setting or sign-in in this window) is the current read.
  it('does not read again while a load runs', async () => {
    await firstRead(() => ipc.getProviderModels.mockResolvedValueOnce(catalog(false)))
    renderHook(() => useCatalogRereadOnFocus(MODEL))
    const reload = Promise.withResolvers<ProviderInfo[]>()
    ipc.getProviderModels.mockReturnValueOnce(reload.promise)
    const loading = useProviderStore.getState().loadProviderModels(SETTINGS)

    focusWindow()
    await act(async () => {
      reload.resolve(catalog(true))
      await loading
    })

    expect(ipc.getProviderModels).toHaveBeenCalledTimes(2)
    expect(listedModels()).toEqual([MODEL])
  })

  it('does not read again before the first read settles', async () => {
    const first = Promise.withResolvers<ProviderInfo[]>()
    ipc.getProviderModels.mockReturnValueOnce(first.promise)
    const loading = useProviderStore.getState().loadProviderModels(SETTINGS)
    renderHook(() => useCatalogRereadOnFocus(MODEL))

    focusWindow()
    await act(async () => {
      first.resolve(catalog(true))
      await loading
    })

    expect(ipc.getProviderModels).toHaveBeenCalledOnce()
    expect(listedModels()).toEqual([MODEL])
  })
})
