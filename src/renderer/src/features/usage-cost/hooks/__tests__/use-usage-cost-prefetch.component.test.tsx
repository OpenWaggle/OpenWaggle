import type { UsageCostLayoutQuery, UsageCostLayoutResult } from '@shared/types/usage-cost'
import { waitFor } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { renderHookWithQueryClient } from '@/test-utils/query-test-utils'
import {
  layoutAnswer,
  resetUsageCostStores,
} from '../../components/__tests__/usage-cost-layouts.test-utils'
import { useUsageCostPreferencesStore } from '../../state/usage-cost-preferences-store'
import { usePrefetchUsageCostPage } from '../use-usage-cost-layout'

const mocks = vi.hoisted(() => ({
  getUsageCostLayout: vi.fn<(query: UsageCostLayoutQuery) => Promise<UsageCostLayoutResult>>(),
}))

vi.mock('@/shared/lib/ipc', async () => ({
  api: (await import('@/test-utils/preload-api')).preloadApi(mocks),
}))

beforeEach(() => {
  resetUsageCostStores()
  mocks.getUsageCostLayout.mockReset()
  mocks.getUsageCostLayout.mockImplementation(layoutAnswer)
})

describe('usePrefetchUsageCostPage', () => {
  it('reads the remembered layout and the Projects totals over the remembered range, once while fresh', async () => {
    useUsageCostPreferencesStore.setState({ layout: 'models', preset: '90d' })
    const { result } = renderHookWithQueryClient(() => usePrefetchUsageCostPage())

    result.current()
    await waitFor(() => expect(mocks.getUsageCostLayout).toHaveBeenCalledTimes(2))
    expect(mocks.getUsageCostLayout.mock.calls.map(([query]) => query)).toEqual([
      { preset: '90d', origin: 'all', layout: 'projects' },
      { preset: '90d', origin: 'all', layout: 'models' },
    ])

    // Pointing at the row again while the answers are fresh reads nothing.
    result.current()
    await Promise.resolve()
    expect(mocks.getUsageCostLayout).toHaveBeenCalledTimes(2)
  })

  it('reads only the Projects layout when it is the remembered one, and survives a failed read', async () => {
    mocks.getUsageCostLayout.mockRejectedValueOnce(new Error('Host is busy.'))
    const { result } = renderHookWithQueryClient(() => usePrefetchUsageCostPage())

    result.current()
    await waitFor(() => expect(mocks.getUsageCostLayout).toHaveBeenCalledTimes(1))
    expect(mocks.getUsageCostLayout).toHaveBeenCalledWith({
      preset: '30d',
      origin: 'all',
      layout: 'projects',
    })
  })
})
