import { DEFAULT_SETTINGS, type Settings } from '@shared/types/settings'
import { fireEvent, render, screen } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const selectProjectFolderMock = vi.fn<() => Promise<string | null>>(async () => null)
const updateSettingsMock = vi.fn<(partial: Partial<Settings>) => Promise<{ ok: true }>>(
  async () => ({ ok: true }),
)

vi.mock('@/shared/lib/ipc', () => ({
  api: {
    selectProjectFolder: () => selectProjectFolderMock(),
    updateSettings: (partial: Partial<Settings>) => updateSettingsMock(partial),
  },
}))

import { usePreferencesStore } from '@/features/settings/state'
import { WorktreeCreationCard } from '../WorktreeCreationCard'

describe('WorktreeCreationCard', () => {
  beforeEach(() => {
    selectProjectFolderMock.mockReset().mockResolvedValue(null)
    updateSettingsMock.mockReset().mockResolvedValue({ ok: true })
    usePreferencesStore.setState({
      ...usePreferencesStore.getInitialState(),
      settings: { ...DEFAULT_SETTINGS },
      isLoaded: true,
    })
  })

  it('commits branch prefix changes on blur and switches branch naming mode', async () => {
    render(<WorktreeCreationCard />)
    const prefixInput = screen.getByLabelText('Branch prefix')
    expect(prefixInput).toHaveValue('ow')
    fireEvent.change(prefixInput, { target: { value: 'team' } })
    fireEvent.blur(prefixInput)
    await vi.waitFor(() => {
      expect(updateSettingsMock).toHaveBeenCalledWith({ worktreeBranchPrefix: 'team' })
    })

    const namingSelect = screen.getByLabelText('Branch naming')
    fireEvent.change(namingSelect, { target: { value: 'custom' } })
    await vi.waitFor(() => {
      expect(updateSettingsMock).toHaveBeenCalledWith({ worktreeBranchNamingMode: 'custom' })
    })
  })

  it('chooses and resets the custom worktrees folder', async () => {
    selectProjectFolderMock.mockResolvedValue('/Volumes/fast/worktrees')
    render(<WorktreeCreationCard />)
    fireEvent.click(screen.getByRole('button', { name: 'Choose…' }))
    await vi.waitFor(() => {
      expect(updateSettingsMock).toHaveBeenCalledWith({
        worktreesDirectory: '/Volumes/fast/worktrees',
      })
    })

    fireEvent.click(screen.getByRole('button', { name: 'Reset' }))
    await vi.waitFor(() => {
      expect(updateSettingsMock).toHaveBeenCalledWith({ worktreesDirectory: null })
    })
  })
})
