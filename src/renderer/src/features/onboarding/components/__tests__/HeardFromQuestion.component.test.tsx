import { DEFAULT_SETTINGS } from '@shared/types/settings'
import type { UsageStatisticsHeardFromQuestion } from '@shared/usage-statistics/heard-from'
import { fireEvent, screen, waitFor, within } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { renderWithQueryClient } from '@/test-utils/query-test-utils'

const { questionMock, answerMock } = vi.hoisted(() => ({
  questionMock: vi.fn<() => Promise<UsageStatisticsHeardFromQuestion>>(),
  answerMock: vi.fn<(answer: string) => Promise<undefined>>(),
}))

vi.mock('@/shared/lib/ipc', async () => ({
  api: (await import('@/test-utils/preload-api')).preloadApi({
    getUsageStatisticsHeardFromQuestion: questionMock,
    answerUsageStatisticsHeardFrom: answerMock,
  }),
}))

import { usePreferencesStore } from '@/features/settings'
import { HeardFromConstants } from '../../constants/heard-from'
import { HeardFromQuestion } from '../HeardFromQuestion'

const QUESTION = 'How did you hear about OpenWaggle?'

function setUsageStatistics(usageStatisticsEnabled: boolean) {
  usePreferencesStore.setState({ settings: { ...DEFAULT_SETTINGS, usageStatisticsEnabled } })
}

describe('HeardFromQuestion', () => {
  beforeEach(() => {
    questionMock.mockReset().mockResolvedValue('ask')
    answerMock.mockReset().mockResolvedValue(undefined)
    setUsageStatistics(true)
  })

  it('offers every fixed choice, Prefer not to say and Skip, saying it is optional', async () => {
    renderWithQueryClient(<HeardFromQuestion />)

    const question = await screen.findByRole('region', { name: QUESTION })
    expect(within(question).getByText(/^Optional\./u)).toBeInTheDocument()
    const choices = within(question).getByRole('group', { name: QUESTION })
    expect(
      within(choices)
        .getAllByRole('button')
        .map((button) => button.textContent),
    ).toEqual([
      'Search engine',
      'Social media',
      'Hacker News',
      'Reddit',
      'YouTube',
      'A friend or colleague',
      'GitHub',
      'A newsletter or blog',
      'An AI assistant',
      'Other',
      'Prefer not to say',
    ])
    expect(within(question).getByRole('button', { name: 'Skip' })).toBeInTheDocument()
  })

  it.each([
    ['Hacker News', 'hacker_news'],
    ['Prefer not to say', 'declined'],
    ['Skip', 'declined'],
  ])('saves %s as %s once and goes away', async (label, answer) => {
    renderWithQueryClient(<HeardFromQuestion />)

    fireEvent.click(await screen.findByRole('button', { name: label }))

    await waitFor(() => expect(answerMock).toHaveBeenCalledExactlyOnceWith(answer))
    expect(screen.queryByRole('region', { name: QUESTION })).toBeNull()
  })

  it('stays away when the save fails instead of asking again', async () => {
    answerMock.mockRejectedValue(new Error('Host unavailable'))
    renderWithQueryClient(<HeardFromQuestion />)

    fireEvent.click(await screen.findByRole('button', { name: 'GitHub' }))

    await waitFor(() => expect(answerMock).toHaveBeenCalled())
    expect(screen.queryByRole('region', { name: QUESTION })).toBeNull()
  })

  it('looks again while it shows, so it goes once the onboarding report is sent', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    try {
      renderWithQueryClient(<HeardFromQuestion />)
      await screen.findByRole('region', { name: QUESTION })

      questionMock.mockResolvedValue('skip')
      await vi.advanceTimersByTimeAsync(HeardFromConstants.RefetchMs)

      await waitFor(() => expect(screen.queryByRole('region', { name: QUESTION })).toBeNull())
      expect(answerMock).not.toHaveBeenCalled()
    } finally {
      vi.useRealTimers()
    }
  })

  it.each(['pending', 'skip'] as const)(
    'shows nothing while the main process says %s',
    async (state) => {
      questionMock.mockResolvedValue(state)
      renderWithQueryClient(<HeardFromQuestion />)

      await waitFor(() => expect(questionMock).toHaveBeenCalled())
      expect(screen.queryByRole('region', { name: QUESTION })).toBeNull()
    },
  )

  it('neither asks nor shows anything while usage statistics are off', async () => {
    setUsageStatistics(false)
    renderWithQueryClient(<HeardFromQuestion />)

    await Promise.resolve()
    expect(questionMock).not.toHaveBeenCalled()
    expect(screen.queryByRole('region', { name: QUESTION })).toBeNull()
  })
})
