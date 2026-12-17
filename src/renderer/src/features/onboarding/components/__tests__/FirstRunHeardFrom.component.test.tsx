import { DEFAULT_SETTINGS } from '@shared/types/settings'
import type { UsageStatisticsHeardFromQuestion } from '@shared/usage-statistics/heard-from'
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { renderHookWithQueryClient } from '@/test-utils/query-test-utils'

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
import { useHeardFromQuestion } from '../../hooks/useHeardFromQuestion'
import { FirstRunHeardFrom } from '../FirstRunHeardFrom'

const QUESTION = 'How did you hear about OpenWaggle?'

function setUsageStatistics(usageStatisticsEnabled: boolean) {
  usePreferencesStore.setState({ settings: { ...DEFAULT_SETTINGS, usageStatisticsEnabled } })
}

describe('FirstRunHeardFrom', () => {
  it('offers every fixed choice and Prefer not to say, saying it is optional and what is sent', () => {
    render(<FirstRunHeardFrom choice={null} onChoose={vi.fn()} />)

    const question = screen.getByRole('region', { name: QUESTION })
    expect(within(question).getByText(/^Optional\./u)).toBeInTheDocument()
    expect(within(question).getByRole('link', { name: 'What is sent' })).toBeInTheDocument()
    const choices = within(question).getByRole('group', { name: QUESTION })
    expect(
      within(choices)
        .getAllByRole('button')
        .map((button) => button.textContent),
    ).toEqual(HeardFromConstants.Choices.map((choice) => choice.label))
  })

  it('marks the chosen answer and reports a new choice', () => {
    const onChoose = vi.fn()
    render(<FirstRunHeardFrom choice="github" onChoose={onChoose} />)

    expect(screen.getByRole('button', { name: 'GitHub' })).toHaveAttribute('aria-pressed', 'true')
    expect(screen.getByRole('button', { name: 'Reddit' })).toHaveAttribute('aria-pressed', 'false')
    fireEvent.click(screen.getByRole('button', { name: 'Hacker News' }))

    expect(onChoose).toHaveBeenCalledExactlyOnceWith('hacker_news')
  })
})

describe('useHeardFromQuestion', () => {
  beforeEach(() => {
    questionMock.mockReset().mockResolvedValue('ask')
    answerMock.mockReset().mockResolvedValue(undefined)
    setUsageStatistics(true)
  })

  it('asks while the main process says ask, and stops asking once answered', async () => {
    const { result } = renderHookWithQueryClient(() => useHeardFromQuestion())
    await waitFor(() => expect(result.current.visible).toBe(true))

    act(() => result.current.answer('hacker_news'))

    await waitFor(() => expect(answerMock).toHaveBeenCalledExactlyOnceWith('hacker_news'))
    expect(result.current.visible).toBe(false)
  })

  it('stops asking when the save fails instead of asking again', async () => {
    answerMock.mockRejectedValue(new Error('Host unavailable'))
    const { result } = renderHookWithQueryClient(() => useHeardFromQuestion())
    await waitFor(() => expect(result.current.visible).toBe(true))

    act(() => result.current.answer('github'))

    await waitFor(() => expect(answerMock).toHaveBeenCalled())
    expect(result.current.visible).toBe(false)
  })

  it('looks again while it asks, so it stops once the onboarding report is sent', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    try {
      const { result } = renderHookWithQueryClient(() => useHeardFromQuestion())
      await waitFor(() => expect(result.current.visible).toBe(true))

      questionMock.mockResolvedValue('skip')
      await vi.advanceTimersByTimeAsync(HeardFromConstants.RefetchMs)

      await waitFor(() => expect(result.current.visible).toBe(false))
      expect(answerMock).not.toHaveBeenCalled()
    } finally {
      vi.useRealTimers()
    }
  })

  it.each(['pending', 'skip'] as const)(
    'asks nothing while the main process says %s',
    async (state) => {
      questionMock.mockResolvedValue(state)
      const { result } = renderHookWithQueryClient(() => useHeardFromQuestion())

      await waitFor(() => expect(questionMock).toHaveBeenCalled())
      expect(result.current.visible).toBe(false)
    },
  )

  it('neither asks the main process nor shows anything while usage statistics are off', async () => {
    setUsageStatistics(false)
    const { result } = renderHookWithQueryClient(() => useHeardFromQuestion())

    await Promise.resolve()
    expect(questionMock).not.toHaveBeenCalled()
    expect(result.current.visible).toBe(false)
  })
})
