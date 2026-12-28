import { DEFAULT_SETTINGS } from '@shared/types/settings'
import { fireEvent, screen, waitFor } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { renderWithQueryClient } from '@/test-utils/query-test-utils'

const { updateSettingsMock } = vi.hoisted(() => ({ updateSettingsMock: vi.fn() }))

vi.mock('@/shared/lib/ipc', async () => ({
  api: (await import('@/test-utils/preload-api')).preloadApi({
    getAppVersion: vi.fn(async () => '0.2.0'),
    getUpdateStatus: vi.fn(async () => ({ type: 'idle' })),
    onUpdateStatus: vi.fn(() => () => {}),
    checkForUpdates: vi.fn(async () => undefined),
    installUpdate: vi.fn(async () => undefined),
    updateSettings: updateSettingsMock,
    getSettings: vi.fn(async () => DEFAULT_SETTINGS),
    getUsageStatisticsBlock: vi.fn(async () => null),
    getCliShimStatus: vi.fn(async () => ({
      management: 'user-shim',
      state: 'installed',
      commandPath: '/tmp/openwaggle',
      onPath: true,
    })),
    showConfirm: vi.fn(async () => true),
  }),
}))

vi.mock('../sections/AgentAccessSection', () => ({ AgentAccessSection: () => null }))

import { usePreferencesStore } from '../../state/preferences-store'
import { GeneralSection } from '../sections/GeneralSection'

const LABEL = 'Resume runs when a usage limit resets'

/** "Resume runs when a usage limit resets" in Settings > General (issue 735). */
describe('the usage-limit resume setting', () => {
  beforeEach(() => {
    updateSettingsMock.mockReset()
    updateSettingsMock.mockResolvedValue({ ok: true })
    usePreferencesStore.setState({ settings: DEFAULT_SETTINGS })
  })

  it('is off, in its own group directly below Context compaction', () => {
    renderWithQueryClient(<GeneralSection />)

    const headings = screen
      .getAllByRole('heading', { level: 3 })
      .map((heading) => heading.textContent)
    expect(headings.indexOf('Usage limits')).toBe(headings.indexOf('Context compaction') + 1)
    expect(screen.getByRole('switch', { name: LABEL })).toHaveAttribute('aria-checked', 'false')
    expect(screen.getByText(/same model/u)).toHaveTextContent(/credits always wait for you/u)
  })

  it('saves the person’s choice when they turn it on', async () => {
    renderWithQueryClient(<GeneralSection />)

    fireEvent.click(screen.getByRole('switch', { name: LABEL }))

    await waitFor(() =>
      expect(updateSettingsMock).toHaveBeenCalledWith({ resumeAtUsageLimitReset: true }),
    )
    await waitFor(() =>
      expect(usePreferencesStore.getState().settings.resumeAtUsageLimitReset).toBe(true),
    )
  })

  it('keeps the switch off when the save fails', async () => {
    updateSettingsMock.mockResolvedValue({ ok: false, error: 'refused' })
    renderWithQueryClient(<GeneralSection />)

    fireEvent.click(screen.getByRole('switch', { name: LABEL }))

    await waitFor(() => expect(updateSettingsMock).toHaveBeenCalled())
    await waitFor(() =>
      expect(screen.getByRole('switch', { name: LABEL })).toHaveAttribute('aria-checked', 'false'),
    )
  })
})
