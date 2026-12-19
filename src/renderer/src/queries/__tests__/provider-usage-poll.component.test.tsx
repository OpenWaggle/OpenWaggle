import type { ProviderUsageReport, ProviderUsageSource } from '@shared/types/provider-usage'
import { useQuery } from '@tanstack/react-query'
import { act } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { renderHookWithQueryClient } from '@/test-utils/query-test-utils'

const mocks = vi.hoisted(() => ({ getProviderUsage: vi.fn() }))
vi.mock('@/shared/lib/ipc', async () => ({
  api: (await import('@/test-utils/preload-api')).preloadApi(mocks),
}))

import { providerUsageQueryOptions } from '../provider-usage'

const SECOND_MS = 1_000
const MINUTE_MS = 60 * SECOND_MS

function report(source: ProviderUsageSource) {
  const value: ProviderUsageReport = {
    providerId: 'anthropic',
    providerName: 'Anthropic',
    planName: null,
    source,
    windows: [],
    updatedAt: 0,
  }
  return value
}

async function advance(milliseconds: number) {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(milliseconds)
  })
}

function renderUsage() {
  return renderHookWithQueryClient(() => useQuery(providerUsageQueryOptions('anthropic')))
}

describe('provider usage poll', () => {
  beforeEach(() => {
    vi.useFakeTimers({ shouldAdvanceTime: false })
    mocks.getProviderUsage.mockReset()
  })
  afterEach(() => {
    vi.useRealTimers()
  })

  it('reads a usage endpoint again every 5 minutes while shown', async () => {
    mocks.getProviderUsage.mockResolvedValue(report('usage-endpoint'))
    renderUsage()
    await advance(0)
    expect(mocks.getProviderUsage).toHaveBeenCalledTimes(1)

    await advance(4 * MINUTE_MS)
    expect(mocks.getProviderUsage).toHaveBeenCalledTimes(1)
    await advance(MINUTE_MS)
    expect(mocks.getProviderUsage).toHaveBeenCalledTimes(2)
  })

  it('follows the latest reply every 30 seconds, since that read costs no request', async () => {
    mocks.getProviderUsage.mockResolvedValue(report('response-headers'))
    renderUsage()
    await advance(0)
    await advance(30 * SECOND_MS)
    expect(mocks.getProviderUsage).toHaveBeenCalledTimes(2)
  })
})
