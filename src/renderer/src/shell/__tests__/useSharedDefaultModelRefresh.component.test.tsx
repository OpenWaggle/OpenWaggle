import { SupportedModelId } from '@shared/types/brand'
import type { ProviderInfo } from '@shared/types/llm'
import { DEFAULT_SETTINGS } from '@shared/types/settings'
import { act, renderHook, waitFor } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { useComposerModel } from '@/features/composer/hooks'
import { useProviderStore } from '@/features/providers/state'
import { usePreferencesStore } from '@/features/settings/state'

const { apiMock } = vi.hoisted(() => ({ apiMock: { getProjectPreferences: vi.fn() } }))
vi.mock('@/shared/lib/ipc', () => ({ api: apiMock }))

const { useSharedDefaultModelRefresh } = await import('../useSharedDefaultModelRefresh')

const OPUS = SupportedModelId('anthropic/claude-opus')
const MINI = SupportedModelId('openai/gpt-mini')

function provider(name: string, id: SupportedModelId) {
  return {
    provider: name,
    displayName: name,
    auth: {
      configured: true,
      source: 'api-key',
      apiKeyConfigured: true,
      apiKeySource: 'api-key',
      oauthConnected: false,
      supportsApiKey: true,
      supportsOAuth: false,
    },
    models: [
      { id, modelId: id, name: id, provider: name, available: true, availableThinkingLevels: [] },
    ],
  } satisfies ProviderInfo
}

/** What `.openwaggle/settings.json` holds now, as the Host reads it. */
let sharedOnDisk: string | undefined

/** The model a New session draft's composer shows, with the refresh the shell mounts. */
function renderDraftLabel(drafting = true) {
  return renderHook(
    ({ draft }: { readonly draft: boolean }) => {
      useSharedDefaultModelRefresh(draft)
      return useComposerModel().model
    },
    { initialProps: { draft: drafting } },
  )
}

describe("a New session draft's shared default", () => {
  beforeEach(() => {
    vi.clearAllMocks()
    apiMock.getProjectPreferences.mockImplementation(async () =>
      sharedOnDisk === undefined ? null : { sharedDefaultModel: sharedOnDisk },
    )
    usePreferencesStore.setState({
      settings: { ...DEFAULT_SETTINGS, projectPath: '/repo', selectedModel: MINI },
    })
    useProviderStore.setState({
      ...useProviderStore.getInitialState(),
      providerModels: [provider('anthropic', OPUS), provider('openai', MINI)],
      // Read when the project opened, before a `git pull` changed the file.
      projectSharedDefaultModel: undefined,
    })
    sharedOnDisk = OPUS
  })

  it('is read again when the draft opens, so its label is what the Host applies', async () => {
    const { result, rerender } = renderDraftLabel(false)
    expect(result.current).toBe(MINI)

    rerender({ draft: true })

    await waitFor(() => expect(result.current).toBe(OPUS))
  })

  it('is read again when the window regains focus', async () => {
    const { result } = renderDraftLabel()
    await waitFor(() => expect(result.current).toBe(OPUS))

    sharedOnDisk = undefined
    act(() => {
      window.dispatchEvent(new Event('focus'))
    })

    await waitFor(() => expect(result.current).toBe(MINI))
  })

  it('is not read while a Session is shown, which runs on its own model', () => {
    renderDraftLabel(false)
    act(() => {
      window.dispatchEvent(new Event('focus'))
    })

    expect(apiMock.getProjectPreferences).not.toHaveBeenCalled()
  })
})
