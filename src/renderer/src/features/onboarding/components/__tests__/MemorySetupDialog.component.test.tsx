import type { Settings } from '@shared/types/settings'
import { DEFAULT_SETTINGS } from '@shared/types/settings'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const { updateSettingsMock } = vi.hoisted(() => ({
  updateSettingsMock:
    vi.fn<(patch: Partial<Settings>) => Promise<{ ok: true } | { ok: false; error: string }>>(),
}))

vi.mock('@/shared/lib/ipc', async () => ({
  api: (await import('@/test-utils/preload-api')).preloadApi({
    updateSettings: updateSettingsMock,
  }),
}))

import { usePreferencesStore } from '@/features/settings'
import { MemorySetupDialog } from '../MemorySetupDialog'

const TITLE = 'The agent can now keep notes'

function pendingSettings() {
  usePreferencesStore.setState({
    settings: {
      ...DEFAULT_SETTINGS,
      memoryInChats: false,
      memoryPersonalNotesInProjects: false,
      memoryExistingUserSetup: 'pending',
    },
    isLoaded: true,
  })
}

/** #622 decision 17: the dialog an existing user sees once after the update. */
describe('MemorySetupDialog', () => {
  beforeEach(() => {
    updateSettingsMock.mockReset().mockResolvedValue({ ok: true })
    pendingSettings()
  })

  it('offers both switches on, the privacy line, Not now and Turn on', () => {
    render(<MemorySetupDialog />)

    expect(screen.getByRole('dialog', { name: TITLE })).toBeInTheDocument()
    expect(screen.getByText(/Memory stays off until you choose\./u)).toBeInTheDocument()
    expect(screen.getByRole('switch', { name: 'Notes in Chats' })).toHaveAttribute(
      'aria-checked',
      'true',
    )
    expect(
      screen.getByRole('switch', { name: 'Use my Personal notes in projects' }),
    ).toHaveAttribute('aria-checked', 'true')
    expect(
      screen.getByText(
        /Notes stay on this computer and are sent to the model you use, like the rest of the conversation\. You can see, edit and delete them in Settings > Memory\./u,
      ),
    ).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Not now' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Turn on' })).toBeInTheDocument()
  })

  it('turns on the switches as chosen and never asks again', async () => {
    render(<MemorySetupDialog />)

    fireEvent.click(screen.getByRole('switch', { name: 'Use my Personal notes in projects' }))
    fireEvent.click(screen.getByRole('button', { name: 'Turn on' }))

    const answer = {
      memoryInChats: true,
      memoryPersonalNotesInProjects: false,
      memoryExistingUserSetup: 'answered',
    }
    await waitFor(() => expect(updateSettingsMock).toHaveBeenCalledWith(answer))
    expect(usePreferencesStore.getState().settings).toMatchObject(answer)
  })

  it.each([
    ['Not now', () => fireEvent.click(screen.getByRole('button', { name: 'Not now' }))],
    ['Escape', () => fireEvent(screen.getByRole('dialog'), new Event('cancel'))],
  ])('leaves notes off after %s and never asks again', async (_label, dismiss) => {
    render(<MemorySetupDialog />)

    dismiss()

    await waitFor(() =>
      expect(updateSettingsMock).toHaveBeenCalledWith({ memoryExistingUserSetup: 'answered' }),
    )
    expect(usePreferencesStore.getState().settings).toMatchObject({
      memoryInChats: false,
      memoryPersonalNotesInProjects: false,
      memoryExistingUserSetup: 'answered',
    })
  })

  it('closes even when the answer could not be saved', async () => {
    updateSettingsMock.mockResolvedValue({ ok: false, error: 'Host unavailable' })
    render(<MemorySetupDialog />)

    fireEvent.click(screen.getByRole('button', { name: 'Not now' }))

    await waitFor(() => expect(updateSettingsMock).toHaveBeenCalled())
    expect(usePreferencesStore.getState().settings.memoryExistingUserSetup).toBe('answered')
  })
})
