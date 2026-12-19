import type { ProviderUsageReport } from '@shared/types/provider-usage'
import { fireEvent, screen, waitFor, within } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { renderWithQueryClient } from '@/test-utils/query-test-utils'

const mocks = vi.hoisted(() => ({
  getProviderUsage: vi.fn<(providerId: string, options?: { refresh?: boolean }) => unknown>(),
}))

vi.mock('@/shared/lib/ipc', async () => ({
  api: (await import('@/test-utils/preload-api')).preloadApi({
    getProviderUsage: (providerId: string, options?: { refresh?: boolean }) =>
      Promise.resolve(mocks.getProviderUsage(providerId, options)),
  }),
}))

import { UsageSummarySection } from '../UsageSummarySection'

const NOW = Date.parse('2026-12-18T11:00:00Z')

function codexReport(overrides: Partial<ProviderUsageReport> = {}) {
  const report: ProviderUsageReport = {
    providerId: 'openai-codex',
    providerName: 'OpenAI Codex',
    planName: 'ChatGPT Pro',
    source: 'usage-endpoint',
    windows: [
      {
        id: '5-hours',
        label: '5 hours',
        usedPercent: 42,
        resetsAt: NOW + (2 * 60 + 14) * 60_000,
      },
      { id: 'week', label: 'Week', usedPercent: 83, resetsAt: null },
      {
        id: 'spend',
        label: 'Spend limit',
        usedPercent: 100,
        resetsAt: null,
        detail: '$150.00 of $150.00',
      },
      { id: 'credits', label: 'Credits', usedPercent: null, resetsAt: null, detail: '62,500 left' },
    ],
    updatedAt: NOW - 3 * 60_000,
    ...overrides,
  }
  return report
}

function windowRow(label: string) {
  const row = screen.getByText(label).closest('[data-usage-window]')
  if (!(row instanceof HTMLElement)) throw new Error(`No usage row for ${label}`)
  return within(row)
}

describe('Session Summary › Usage', () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'], now: NOW })
    mocks.getProviderUsage.mockReset()
    mocks.getProviderUsage.mockReturnValue(codexReport())
  })

  it('shows the provider and plan, a bar per window, the reset and when it was read', async () => {
    renderWithQueryClient(<UsageSummarySection model="openai-codex/gpt-6.2-sol" />)

    expect(await screen.findByText('OpenAI Codex · ChatGPT Pro')).toBeInTheDocument()
    expect(mocks.getProviderUsage).toHaveBeenCalledWith('openai-codex', undefined)
    expect(screen.getByRole('meter', { name: '5 hours used' })).toHaveAttribute('value', '42')
    expect(windowRow('5 hours').getByText('42% used')).toBeInTheDocument()
    expect(windowRow('5 hours').getByText('Resets in 2 h 14 min')).toBeInTheDocument()
    // A balance has no bar: its row shows the amount instead.
    expect(windowRow('Credits').getByText('62,500 left')).toBeInTheDocument()
    expect(screen.queryByRole('meter', { name: 'Credits used' })).toBeNull()
    expect(screen.getByText('Updated 3 min ago')).toBeInTheDocument()
  })

  it('tags a window Near limit from 80% used and Limit reached at 100%', async () => {
    renderWithQueryClient(<UsageSummarySection model="openai-codex/gpt-6.2-sol" />)
    await screen.findByText('OpenAI Codex · ChatGPT Pro')

    expect(windowRow('5 hours').queryByText(/Near limit|Limit reached/u)).toBeNull()
    expect(windowRow('Week').getByText('Near limit')).toBeInTheDocument()
    expect(windowRow('Spend limit').getByText('Limit reached')).toBeInTheDocument()
    expect(windowRow('Spend limit').getByText('$150.00 of $150.00')).toBeInTheDocument()
  })

  it('never shows a percent that disagrees with the tag beside it', async () => {
    mocks.getProviderUsage.mockReturnValue(
      codexReport({
        windows: [
          { id: 'week', label: 'Week', usedPercent: 99.6, resetsAt: null },
          { id: '5-hours', label: '5 hours', usedPercent: 79.9, resetsAt: null },
        ],
      }),
    )
    renderWithQueryClient(<UsageSummarySection model="openai-codex/gpt-6.2-sol" />)
    await screen.findByText('OpenAI Codex · ChatGPT Pro')

    expect(windowRow('Week').getByText('99% used')).toBeInTheDocument()
    expect(windowRow('Week').getByText('Near limit')).toBeInTheDocument()
    expect(windowRow('5 hours').getByText('79% used')).toBeInTheDocument()
    expect(windowRow('5 hours').queryByText(/Near limit|Limit reached/u)).toBeNull()
  })

  it('shows no section for a provider without a reader, or a Session without a model', async () => {
    mocks.getProviderUsage.mockReturnValue(null)
    const { container } = renderWithQueryClient(
      <UsageSummarySection model="google/gemini-4-argon" />,
    )
    await waitFor(() => expect(mocks.getProviderUsage).toHaveBeenCalledWith('google', undefined))
    expect(container).toBeEmptyDOMElement()

    mocks.getProviderUsage.mockClear()
    const draft = renderWithQueryClient(<UsageSummarySection model={undefined} />)
    expect(draft.container).toBeEmptyDOMElement()
    expect(mocks.getProviderUsage).not.toHaveBeenCalled()
  })

  it('says why the numbers are not fresh, beside the last ones read', async () => {
    mocks.getProviderUsage.mockReturnValue(
      codexReport({ problem: { kind: 'rate-limited', retryAt: NOW + 5 * 60_000 } }),
    )
    renderWithQueryClient(<UsageSummarySection model="openai-codex/gpt-6.2-sol" />)

    expect(await screen.findByRole('status')).toHaveTextContent(
      /^OpenAI Codex asked OpenWaggle to wait\. It reads again after .+\.$/u,
    )
    expect(screen.getByText('42% used')).toBeInTheDocument()
  })

  it('reads again when the person presses Refresh', async () => {
    renderWithQueryClient(<UsageSummarySection model="openai-codex/gpt-6.2-sol" />)
    await screen.findByText('Updated 3 min ago')
    mocks.getProviderUsage.mockReturnValue(codexReport({ updatedAt: NOW }))

    fireEvent.click(screen.getByRole('button', { name: 'Refresh usage' }))

    expect(await screen.findByText('Updated just now')).toBeInTheDocument()
    expect(mocks.getProviderUsage).toHaveBeenLastCalledWith('openai-codex', { refresh: true })
  })
})
