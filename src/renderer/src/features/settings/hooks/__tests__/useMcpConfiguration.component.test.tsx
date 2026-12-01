import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { act, renderHook, waitFor } from '@testing-library/react'
import type { ReactNode } from 'react'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const ipc = vi.hoisted(() => ({
  getMcpConfiguration: vi.fn(),
  getMcpServerStatuses: vi.fn(),
}))

vi.mock('@/shared/lib/ipc', () => ({
  api: {
    getMcpConfiguration: ipc.getMcpConfiguration,
    getMcpServerStatuses: ipc.getMcpServerStatuses,
  },
}))

import { useMcpConfiguration } from '../useMcpConfiguration'

const PROJECT = '/repo'

function wrapper({ children }: { children: ReactNode }) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  return <QueryClientProvider client={client}>{children}</QueryClientProvider>
}

beforeEach(() => {
  vi.clearAllMocks()
  ipc.getMcpConfiguration.mockResolvedValue({ servers: [] })
  ipc.getMcpServerStatuses.mockResolvedValue([])
})

describe('useMcpConfiguration', () => {
  it('reads server states again when the window regains focus, and stops once unmounted', async () => {
    const view = renderHook(() => useMcpConfiguration(PROJECT), { wrapper })
    await waitFor(() => expect(view.result.current.isLoading).toBe(false))
    expect(ipc.getMcpServerStatuses).toHaveBeenCalledTimes(1)

    // A sign-in made in a terminal while the window was in the background.
    act(() => {
      window.dispatchEvent(new Event('focus'))
    })

    await waitFor(() => expect(ipc.getMcpServerStatuses).toHaveBeenCalledTimes(2))
    expect(ipc.getMcpServerStatuses).toHaveBeenLastCalledWith({ projectPath: PROJECT })
    expect(ipc.getMcpConfiguration).toHaveBeenCalledTimes(1)

    view.unmount()
    window.dispatchEvent(new Event('focus'))
    expect(ipc.getMcpServerStatuses).toHaveBeenCalledTimes(2)
  })
})
