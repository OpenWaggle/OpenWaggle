import { DEFAULT_SETTINGS } from '@shared/types/settings'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { queryKeys } from '@/queries/query-keys'
import { rendererQueryClient } from '@/queries/query-client'

const { updateSettingsMock } = vi.hoisted(() => ({ updateSettingsMock: vi.fn() }))

vi.mock('@/shared/lib/ipc', async () => ({
  api: (await import('@/test-utils/preload-api')).preloadApi({
    updateSettings: updateSettingsMock,
    getSettings: vi.fn(async () => DEFAULT_SETTINGS),
  }),
}))

import { usePreferencesStore } from '../../state/preferences-store'
import { ProjectIconsAppearanceSettings } from '../sections/ProjectIconsAppearanceSettings'

const LABEL = 'Use git host avatars as project icons'

describe('the git host avatar setting', () => {
  beforeEach(() => {
    updateSettingsMock.mockReset()
    updateSettingsMock.mockResolvedValue({ ok: true })
    usePreferencesStore.setState({ settings: DEFAULT_SETTINGS })
  })

  it('is on by default', () => {
    render(<ProjectIconsAppearanceSettings />)

    expect(screen.getByRole('switch', { name: LABEL })).toHaveAttribute('aria-checked', 'true')
  })

  it('saves the choice and reads every project icon again', async () => {
    render(<ProjectIconsAppearanceSettings />)
    rendererQueryClient.setQueryData(queryKeys.projectIcon('/work/app'), { kind: 'none' })

    fireEvent.click(screen.getByRole('switch', { name: LABEL }))

    await waitFor(() =>
      expect(updateSettingsMock).toHaveBeenCalledWith({ useGitHostProjectAvatars: false }),
    )
    await waitFor(() =>
      expect(
        rendererQueryClient.getQueryState(queryKeys.projectIcon('/work/app'))?.isInvalidated,
      ).toBe(true),
    )
    expect(usePreferencesStore.getState().settings.useGitHostProjectAvatars).toBe(false)
  })
})
