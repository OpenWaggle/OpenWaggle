import { fireEvent, screen, waitFor, within } from '@testing-library/react'
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { catalogProvider, ENV_ANTHROPIC } from '@/test-utils/first-run-fixtures'

const { apiMock } = vi.hoisted(() => ({
  apiMock: {
    detectOllama: vi.fn(),
    connectOllama: vi.fn(),
    prepareSampleProject: vi.fn(),
    setEnabledModels: vi.fn(),
    getProviderModels: vi.fn(),
    getAuthAccountInfos: vi.fn(),
    startOAuth: vi.fn(),
    getUsageStatisticsHeardFromQuestion: vi.fn(),
    answerUsageStatisticsHeardFrom: vi.fn(),
    previewMcpImports: vi.fn(),
    applyMcpImports: vi.fn(),
    updateSettings: vi.fn(),
    discoverAgentDefinitionImports: vi.fn(),
    manageAgentDefinitions: vi.fn(),
  },
}))

vi.mock('@/shared/lib/ipc', async () => ({
  api: (await import('@/test-utils/preload-api')).preloadApi(apiMock),
}))

import { useFirstRunStore } from '@/features/onboarding/state'
import { usePreferencesStore } from '@/features/settings'
import {
  DIALOG,
  dialog,
  enableEnvironmentModel,
  HEARD_FROM,
  moveTo,
  renderWelcome,
  resetFirstRun,
  SAMPLE_PATH,
  SETTINGS_VIEW_IMPORT_TIMEOUT_MS,
  showProviders,
} from './first-run-dialog.test-harness'

describe('the first-run dialog: its project and prompt pages, and closing it', () => {
  beforeAll(async () => {
    await import('@/features/settings/components')
  }, SETTINGS_VIEW_IMPORT_TIMEOUT_MS)

  beforeEach(() => resetFirstRun(apiMock))

  it('opens the sample project from the project page, then suggests prompts written for it', async () => {
    enableEnvironmentModel()
    apiMock.prepareSampleProject.mockResolvedValue(SAMPLE_PATH)
    const { onSelectProjectPath, unmount } = await renderWelcome()

    await moveTo('4. Choose a project')
    expect(within(await dialog()).getByRole('button', { name: 'Next' })).toBeDisabled()
    fireEvent.click(within(await dialog()).getByRole('button', { name: /Try the sample project/u }))

    await waitFor(() => expect(onSelectProjectPath).toHaveBeenCalledExactlyOnceWith(SAMPLE_PATH))
    unmount()

    const { onSendPrompt } = await renderWelcome(SAMPLE_PATH)
    await moveTo('5. Send your first prompt')
    const modal = await dialog()
    expect(within(modal).getByText(/the sample project/u)).toBeInTheDocument()
    expect(within(modal).getAllByRole('radio')[0]).toBeChecked()
    fireEvent.click(within(modal).getByRole('radio', { name: /Explain how this project/u }))
    fireEvent.click(within(modal).getByRole('button', { name: 'Send prompt' }))

    await waitFor(() =>
      expect(onSendPrompt).toHaveBeenCalledExactlyOnceWith(
        'Explain how this project is organized and what each file does.',
      ),
    )
    await waitFor(() => expect(useFirstRunStore.getState().status).toBe('done'))
    expect(screen.queryByRole('dialog', { name: DIALOG })).toBeNull()
  })

  it('opens a recent folder, and moves between the project and prompt pages', async () => {
    enableEnvironmentModel()
    const { onSelectProjectPath, unmount } = await renderWelcome(null, ['/Users/ada/code/shop'])

    await moveTo('4. Choose a project')
    fireEvent.click(within(await dialog()).getByRole('button', { name: 'shop' }))
    expect(onSelectProjectPath).toHaveBeenCalledExactlyOnceWith('/Users/ada/code/shop')

    unmount()
    await renderWelcome('/Users/ada/code/shop', ['/Users/ada/code/shop'])
    await moveTo('5. Send your first prompt')
    const modal = await dialog()
    expect(within(modal).getAllByRole('radio')[0]).toHaveAccessibleName(/^Give me a short tour/u)
    fireEvent.click(within(modal).getByRole('button', { name: 'Back' }))
    expect(within(modal).getByRole('button', { name: 'shop' })).toHaveAttribute(
      'aria-pressed',
      'true',
    )
    fireEvent.click(within(modal).getByRole('button', { name: 'Next' }))
    expect(within(modal).getByRole('button', { name: 'Send prompt' })).toBeEnabled()
  })

  it('saves the heard-from choice when a link to Settings closes the dialog', async () => {
    enableEnvironmentModel()
    showProviders([
      ENV_ANTHROPIC,
      catalogProvider({ provider: 'acme-cloud', displayName: 'Acme Cloud', supportsApiKey: false }),
    ])
    await renderWelcome(SAMPLE_PATH)
    await moveTo('5. Send your first prompt')

    const modal = await dialog()
    const question = await within(modal).findByRole('region', { name: HEARD_FROM })
    fireEvent.click(within(question).getByRole('button', { name: 'Reddit' }))
    for (const _page of [4, 3, 2, 1]) {
      fireEvent.click(within(modal).getByRole('button', { name: 'Back' }))
    }
    fireEvent.click(within(modal).getByRole('button', { name: /^Show all/u }))
    fireEvent.click(within(modal).getByRole('button', { name: 'Set up in Settings' }))

    await waitFor(() =>
      expect(apiMock.answerUsageStatisticsHeardFrom).toHaveBeenCalledExactlyOnceWith('reddit'),
    )
    expect(useFirstRunStore.getState().status).toBe('done')
  })

  it('says when the sample project could not be written', async () => {
    enableEnvironmentModel()
    apiMock.prepareSampleProject.mockRejectedValue(
      new Error("Error invoking remote method 'first-run:prepare-sample-project': EACCES"),
    )
    const { onSelectProjectPath } = await renderWelcome()

    await moveTo('4. Choose a project')
    fireEvent.click(within(await dialog()).getByRole('button', { name: /Try the sample project/u }))

    expect(await within(await dialog()).findByRole('alert')).toHaveTextContent('EACCES')
    expect(onSelectProjectPath).not.toHaveBeenCalled()
  })

  it('sends no heard-from answer when none was chosen, and asks nothing while statistics are off', async () => {
    enableEnvironmentModel()
    usePreferencesStore.setState({
      settings: { ...usePreferencesStore.getState().settings, usageStatisticsEnabled: false },
    })
    await renderWelcome(SAMPLE_PATH)
    await moveTo('5. Send your first prompt')

    const modal = await dialog()
    expect(within(modal).queryByRole('region', { name: HEARD_FROM })).toBeNull()
    fireEvent.click(within(modal).getByRole('button', { name: 'Skip for now' }))

    expect(apiMock.getUsageStatisticsHeardFromQuestion).not.toHaveBeenCalled()
    expect(apiMock.answerUsageStatisticsHeardFrom).not.toHaveBeenCalled()
  })

  it('closes for good with Escape', async () => {
    await renderWelcome()

    fireEvent(await dialog(), new Event('cancel', { cancelable: true }))

    await waitFor(() => expect(useFirstRunStore.getState().status).toBe('done'))
    expect(screen.queryByRole('dialog', { name: DIALOG })).toBeNull()
  })

  it.each([
    ['Send prompt', 'github'],
    ['Skip for now', 'github'],
  ])('saves the heard-from choice once, when %s closes the dialog', async (button, answer) => {
    enableEnvironmentModel()
    await renderWelcome(SAMPLE_PATH)
    await moveTo('5. Send your first prompt')

    const modal = await dialog()
    const question = await within(modal).findByRole('region', { name: HEARD_FROM })
    fireEvent.click(within(question).getByRole('button', { name: 'Reddit' }))
    fireEvent.click(within(question).getByRole('button', { name: 'GitHub' }))
    expect(apiMock.answerUsageStatisticsHeardFrom).not.toHaveBeenCalled()
    fireEvent.click(within(modal).getByRole('button', { name: button }))

    await waitFor(() =>
      expect(apiMock.answerUsageStatisticsHeardFrom).toHaveBeenCalledExactlyOnceWith(answer),
    )
  })

  it.each([
    [
      'Skip for now',
      (modal: HTMLElement) => within(modal).getByRole('button', { name: 'Skip for now' }),
    ],
    [
      'Close',
      (modal: HTMLElement) => within(modal).getByRole('button', { name: 'Close and skip setup' }),
    ],
  ])('closes for good with %s', async (_label, control) => {
    await renderWelcome()

    fireEvent.click(control(await dialog()))

    expect(screen.queryByRole('dialog', { name: DIALOG })).toBeNull()
    expect(useFirstRunStore.getState().status).toBe('done')
  })
})
