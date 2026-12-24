import { act, waitFor } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { renderHookWithQueryClient } from '@/test-utils/query-test-utils'
import { useChangeRequestList } from '../change-request-page'
import { useChangeRequestDetail } from '../change-request-page-sections'
import { useChangeRequestWrite } from '../change-request-page-writes'

/* A write answers once the request is read again, not after the lists' searches (#702). */

const mocks = vi.hoisted(() => ({
  readChangeRequest: vi.fn(),
  writeChangeRequest: vi.fn(),
  listHostChangeRequests: vi.fn(),
}))

vi.mock('@/shared/lib/ipc', async () => ({
  api: (await import('@/test-utils/preload-api')).preloadApi({
    readChangeRequest: mocks.readChangeRequest,
    writeChangeRequest: mocks.writeChangeRequest,
    listHostChangeRequests: mocks.listHostChangeRequests,
    onSessionHostEvent: () => () => undefined,
    onSessionHostResyncRequired: () => () => undefined,
  }),
}))

const URL = 'https://github.com/o/r/pull/12'

beforeEach(() => {
  vi.clearAllMocks()
})

describe('a title save', () => {
  it('answers once the request is read again, without waiting for the lists', async () => {
    mocks.readChangeRequest.mockResolvedValue({ section: 'detail', outcome: { ok: true } })
    mocks.listHostChangeRequests.mockResolvedValueOnce({ hosts: [] })
    const { result } = renderHookWithQueryClient(() => ({
      list: useChangeRequestList({ view: 'mine', state: 'open', filters: {} }),
      detail: useChangeRequestDetail(URL),
      write: useChangeRequestWrite(URL),
    }))
    await waitFor(() => expect(result.current.list.result).not.toBeNull())
    // The list's search after the write never answers.
    mocks.listHostChangeRequests.mockImplementation(() => new Promise(() => undefined))
    mocks.writeChangeRequest.mockResolvedValue({ status: 'done', detail: null })

    const answer = await act(() => result.current.write.write({ action: 'update', title: 'New' }))

    expect(answer).toEqual({ status: 'done', detail: null })
    expect(mocks.readChangeRequest).toHaveBeenCalledTimes(2)
    expect(mocks.listHostChangeRequests).toHaveBeenCalledTimes(2)
  })
})
