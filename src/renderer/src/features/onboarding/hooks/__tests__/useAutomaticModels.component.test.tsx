import { SupportedModelId } from '@shared/types/brand'
import type { ProviderInfo } from '@shared/types/llm'
import { DEFAULT_SETTINGS } from '@shared/types/settings'
import { act, renderHook, waitFor } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { ENV_ANTHROPIC, NOT_CONNECTED } from '@/test-utils/first-run-fixtures'

const { apiMock, windowRole } = vi.hoisted(() => ({
  apiMock: { setEnabledModels: vi.fn() },
  windowRole: { popOut: false },
}))

vi.mock('@/shared/lib/ipc', async () => ({
  api: (await import('@/test-utils/preload-api')).preloadApi(apiMock),
}))
vi.mock('@/shared/lib/window-role', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/shared/lib/window-role')>()),
  isPopOutWindow: () => windowRole.popOut,
}))

import { useProviderStore } from '@/features/providers/state'
import { usePreferencesStore } from '@/features/settings'
import { useFirstRunStore } from '../../state/first-run-store'
import { useAutomaticModels } from '../useAutomaticModels'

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
  beforeEach(() => {
    vi.clearAllMocks()
    windowRole.popOut = false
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
})
