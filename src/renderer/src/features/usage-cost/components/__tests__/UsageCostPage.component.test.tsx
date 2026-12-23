import type { UsageCostLayoutQuery, UsageCostLayoutResult } from '@shared/types/usage-cost'
import { act, fireEvent, screen, waitFor, within } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { renderWithQueryClient } from '@/test-utils/query-test-utils'
import { useUsageCostPageStore } from '../../state/usage-cost-page-store'
import { useUsageCostPreferencesStore } from '../../state/usage-cost-preferences-store'
import { UsageCostPageView } from '../UsageCostPage'
import { layoutAnswer, projectsLayout, resetUsageCostStores } from './usage-cost-layouts.test-utils'

const mocks = vi.hoisted(() => ({
  getUsageCostLayout: vi.fn<(query: UsageCostLayoutQuery) => Promise<UsageCostLayoutResult>>(),
}))

vi.mock('@/shared/lib/ipc', async () => ({
  api: (await import('@/test-utils/preload-api')).preloadApi(mocks),
}))

const totals = () => screen.getByRole('region', { name: 'Totals' })
const totalOf = (label: string) => within(totals()).getByText(label).nextElementSibling

beforeEach(() => {
  resetUsageCostStores()
  mocks.getUsageCostLayout.mockReset()
  mocks.getUsageCostLayout.mockImplementation(layoutAnswer)
})

describe('UsageCostPage', () => {
  it('draws the page frame at once and fills in the totals and projects when the scan lands', async () => {
    let answer: (result: UsageCostLayoutResult) => void = () => {}
    mocks.getUsageCostLayout.mockReturnValueOnce(new Promise((resolve) => (answer = resolve)))
    renderWithQueryClient(<UsageCostPageView />)

    expect(screen.getByRole('heading', { name: 'Usage & Cost' })).toBeInTheDocument()
    expect(screen.getByRole('tab', { name: 'Projects', selected: true })).toBeInTheDocument()
    expect(screen.getByText('Scanning Pi sessions…')).toBeInTheDocument()
    expect(totalOf('Estimated spend')).toHaveTextContent('—')

    act(() => answer(projectsLayout({ preset: '30d', origin: 'all', layout: 'projects' })))
    expect(await screen.findByRole('checkbox', { name: 'Alpha' })).toBeInTheDocument()
    expect(totalOf('Estimated spend')).toHaveTextContent('$6.00')
    expect(totalOf('Tokens')).toHaveTextContent('1.5k')
    expect(totalOf('Sessions')).toHaveTextContent('4')
    expect(totalOf('Worktrees')).toHaveTextContent('2')
    const alpha = screen.getByRole('checkbox', { name: 'Alpha' }).closest('li')
    expect(alpha).toHaveTextContent('3 sessions')
    expect(alpha).toHaveTextContent('2 worktrees')
    // The display path is a tooltip; the raw absolute path never renders.
    expect(screen.queryByText('/Users/dev/Projects/alpha')).toBeNull()
    expect(mocks.getUsageCostLayout).toHaveBeenCalledWith({
      preset: '30d',
      origin: 'all',
      layout: 'projects',
    })
  })

  it('says how much of the usage has no price, and keeps the cost-tier footer', async () => {
    renderWithQueryClient(<UsageCostPageView />)

    expect(await screen.findByText(/7% of these tokens have no recorded price/)).toBeInTheDocument()
    expect(screen.getByRole('contentinfo')).toHaveTextContent(
      'costs recorded in session history, unpriced tokens excluded from cost · Origin: all Pi sessions.',
    )
  })

  it('shows an empty state when nothing was used in the range', async () => {
    mocks.getUsageCostLayout.mockImplementation((query) =>
      Promise.resolve({ ...projectsLayout(query), projects: [] }),
    )
    renderWithQueryClient(<UsageCostPageView />)

    expect(await screen.findByText('No spending in this window')).toBeInTheDocument()
    expect(screen.queryByRole('group', { name: 'Daily spend by project' })).toBeNull()
  })

  it('offers a retry when the scan fails', async () => {
    mocks.getUsageCostLayout.mockRejectedValueOnce(new Error('Scan failed.'))
    renderWithQueryClient(<UsageCostPageView />)

    expect(await screen.findByText('Usage & Cost is unavailable')).toBeInTheDocument()
    expect(screen.getByText('Scan failed.')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }))
    expect(await screen.findByRole('checkbox', { name: 'Alpha' })).toBeInTheDocument()
  })

  it('keeps the last numbers on screen, marked as updating, while a new range loads', async () => {
    renderWithQueryClient(<UsageCostPageView />)
    await screen.findByRole('checkbox', { name: 'Alpha' })
    let answer: (result: UsageCostLayoutResult) => void = () => {}
    mocks.getUsageCostLayout.mockReturnValueOnce(new Promise((resolve) => (answer = resolve)))

    fireEvent.click(screen.getByRole('radio', { name: '7d' }))

    expect(await screen.findByText('Updating…')).toBeInTheDocument()
    expect(totalOf('Estimated spend')).toHaveTextContent('$6.00')
    expect(screen.getByRole('checkbox', { name: 'Alpha' }).closest('[aria-busy]')).toHaveAttribute(
      'aria-busy',
      'true',
    )
    expect(screen.queryByText('Scanning Pi sessions…')).toBeNull()

    const sevenDays = projectsLayout({ preset: '7d', origin: 'all', layout: 'projects' })
    act(() => answer({ ...sevenDays, projects: sevenDays.projects.slice(1) }))
    await waitFor(() => expect(totalOf('Estimated spend')).toHaveTextContent('$2.00'))
    expect(screen.queryByText('Updating…')).toBeNull()
    expect(mocks.getUsageCostLayout).toHaveBeenLastCalledWith({
      preset: '7d',
      origin: 'all',
      layout: 'projects',
    })
  })

  it('remembers the layout, the Cost/Tokens switch and the range on this machine', async () => {
    renderWithQueryClient(<UsageCostPageView />)
    await screen.findByRole('checkbox', { name: 'Alpha' })
    fireEvent.click(screen.getByRole('tab', { name: 'Models' }))
    fireEvent.click(screen.getByRole('radio', { name: 'Tokens' }))
    fireEvent.click(screen.getByRole('radio', { name: '90d' }))

    const stored: unknown = JSON.parse(
      window.localStorage.getItem('openwaggle:usage-cost:v1') ?? '{}',
    )
    expect(stored).toMatchObject({ state: { layout: 'models', metric: 'tokens', preset: '90d' } })
  })

  it('opens on the remembered preferences, ignoring an unreadable one', async () => {
    window.localStorage.setItem(
      'openwaggle:usage-cost:v1',
      JSON.stringify({
        state: { layout: 'hives', metric: 'tokens', preset: 'forever' },
        version: 0,
      }),
    )
    await useUsageCostPreferencesStore.persist.rehydrate()
    renderWithQueryClient(<UsageCostPageView />)

    expect(
      screen.getByRole('tab', { name: 'Hives & sessions', selected: true }),
    ).toBeInTheDocument()
    expect(screen.getByRole('radio', { name: 'Tokens' })).toHaveAttribute('aria-checked', 'true')
    expect(screen.getByRole('radio', { name: '30d' })).toHaveAttribute('aria-checked', 'true')
    await waitFor(() =>
      expect(mocks.getUsageCostLayout).toHaveBeenCalledWith({
        preset: '30d',
        origin: 'all',
        layout: 'hives',
      }),
    )
  })

  it('forgets ticked projects, the pinned day and the origin when the page closes', async () => {
    const { unmount } = renderWithQueryClient(<UsageCostPageView />)
    fireEvent.click(await screen.findByRole('checkbox', { name: 'Alpha' }))
    fireEvent.click(screen.getByRole('button', { name: 'Dec 22, $3.00' }))
    fireEvent.click(screen.getByRole('radio', { name: 'OpenWaggle' }))
    expect(useUsageCostPageStore.getState()).toMatchObject({
      pinned: '2026-12-22',
      origin: 'openwaggle',
    })

    unmount()

    expect(useUsageCostPageStore.getState()).toMatchObject({
      ticked: [],
      pinned: null,
      origin: 'all',
    })
  })
})
