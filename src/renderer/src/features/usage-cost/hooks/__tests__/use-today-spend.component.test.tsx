import type { UsageCostDay, UsageCostQuery, UsageCostView } from '@shared/types/usage-cost'
import { waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { renderHookWithQueryClient } from '@/test-utils/query-test-utils'
import { useTodaySpend } from '../use-today-spend'

const mocks = vi.hoisted(() => ({
  getUsageCostView: vi.fn<(query: UsageCostQuery) => Promise<UsageCostView>>(),
}))

vi.mock('@/shared/lib/ipc', async () => ({
  api: (await import('@/test-utils/preload-api')).preloadApi(mocks),
}))

const NOW = new Date(2026, 11, 18, 15, 30)
const NO_TOKENS = { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 }

function day(key: string, recordedCostUsd: number, estimatedCostUsd = 0) {
  const bucket: UsageCostDay = {
    day: key,
    tokens: NO_TOKENS,
    recordedCostUsd,
    estimatedCostUsd,
    unpricedTokens: 0,
  }
  return bucket
}

function view(days: readonly UsageCostDay[]) {
  const shown: UsageCostView = {
    query: { preset: '7d', origin: 'all' },
    generatedAtMs: NOW.getTime(),
    rangeStartMs: null,
    rangeEndMs: NOW.getTime(),
    totals: day('total', 0),
    unpricedShare: 0,
    days,
    models: [],
    projects: [],
    sessionCount: 0,
    scannedFiles: 0,
    scannedFilesCached: 0,
    scanDurationMs: 0,
  }
  return shown
}

beforeEach(() => {
  vi.useFakeTimers({ now: NOW, toFake: ['Date'] })
  mocks.getUsageCostView.mockReset()
})
afterEach(() => vi.useRealTimers())

describe('useTodaySpend', () => {
  it('reads the page view over seven days and writes today’s spend as the page does', async () => {
    mocks.getUsageCostView.mockResolvedValue(
      view([day('2026-12-17', 9), day('2026-12-18', 40.5, 1.3)]),
    )

    const { result } = renderHookWithQueryClient(() => useTodaySpend())

    await waitFor(() => expect(result.current).toBe('$41.80'))
    expect(mocks.getUsageCostView).toHaveBeenCalledExactlyOnceWith({ preset: '7d', origin: 'all' })
  })

  it.each([
    ['nothing was spent today', () => Promise.resolve(view([day('2026-12-18', 0)]))],
    ['only other days had spend', () => Promise.resolve(view([day('2026-12-17', 3)]))],
    ['the scan failed', () => Promise.reject(new Error('Scan failed.'))],
  ])('is null when %s', async (_name, answer) => {
    mocks.getUsageCostView.mockImplementation(answer)

    const { result, client } = renderHookWithQueryClient(() => useTodaySpend())

    await waitFor(() => expect(mocks.getUsageCostView).toHaveBeenCalled())
    await waitFor(() => expect(client.isFetching()).toBe(0))
    expect(result.current).toBeNull()
  })
})
