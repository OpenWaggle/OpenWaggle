import { queryOptions, useQuery } from '@tanstack/react-query'
import { act } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { electronInvokeError } from '@/test-utils/electron-invoke-error'
import { renderHookWithQueryClient } from '@/test-utils/query-test-utils'
import { retryFailedRead } from '../failed-read-retry'

const SECOND_MS = 1_000
const MINUTE_MS = 60 * SECOND_MS
const FLUSH_MS = 10

/** A panel read: refused while the Host is away, then answered once it is back. */
function renderRead(read: () => Promise<string>) {
  return renderHookWithQueryClient(() => {
    const query = useQuery(
      queryOptions({
        queryKey: ['failed-read-retry-schedule'],
        queryFn: read,
        refetchInterval: (current) => retryFailedRead(current),
      }),
    )
    // Read during render, so React Query re-renders when they change.
    return { isError: query.isError, data: query.data }
  })
}

async function advance(milliseconds: number) {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(milliseconds)
  })
}

/** When each read was made, in milliseconds of the fake clock. */
const readCalledAt: number[] = []

/*
 * Review of the restart fix (P3): a failed panel read was read again every 5 s for good, so a
 * read that can never succeed polled the Host for as long as its panel was shown.
 */
describe('retryFailedRead', () => {
  beforeEach(() => {
    vi.useFakeTimers({ shouldAdvanceTime: false })
    readCalledAt.length = 0
  })
  afterEach(() => {
    vi.useRealTimers()
  })

  it('backs off from 5 s, doubling up to a minute, while the Host stays away', async () => {
    const read = vi.fn(() => {
      readCalledAt.push(Date.now())
      return Promise.reject(electronInvokeError('project-actions:manage'))
    })
    const startedAt = Date.now()
    renderRead(read)

    await advance(5 * MINUTE_MS)

    const seconds = readCalledAt.map((at) => Math.round((at - startedAt) / SECOND_MS))
    expect(seconds).toEqual([0, 5, 15, 35, 75, 135, 195, 255])
  })

  it('stops reading once a read heals', async () => {
    let hostBack = false
    const read = vi.fn(() =>
      hostBack
        ? Promise.resolve('answered')
        : Promise.reject(electronInvokeError('project-actions:manage')),
    )
    const { result } = renderRead(read)
    await advance(FLUSH_MS)
    expect(result.current.isError).toBe(true)

    hostBack = true
    await advance(5 * SECOND_MS)
    expect(result.current.data).toBe('answered')
    const calls = read.mock.calls.length

    await advance(5 * MINUTE_MS)
    expect(read).toHaveBeenCalledTimes(calls)
  })

  it('starts again from 5 s when a read fails after it healed', async () => {
    let hostBack = false
    const read = vi.fn(() =>
      hostBack
        ? Promise.resolve('answered')
        : Promise.reject(electronInvokeError('project-actions:manage')),
    )
    const { client } = renderRead(read)
    await advance(35 * SECOND_MS + FLUSH_MS)
    expect(read).toHaveBeenCalledTimes(4)
    hostBack = true
    await advance(40 * SECOND_MS)
    expect(read).toHaveBeenCalledTimes(5)

    hostBack = false
    await act(async () => {
      await client.refetchQueries({ queryKey: ['failed-read-retry-schedule'] })
    })
    await advance(5 * SECOND_MS)

    expect(read).toHaveBeenCalledTimes(7)
  })

  it.each([
    'LocalSessionClientProtocolError: This Session has no active Workspace.',
    'LocalSessionClientProtocolError: This Session belongs to a different project.',
    'Error: Unexpected action run response.',
  ])('does not read again a refusal waiting cannot heal (%s)', async (refusal) => {
    const read = vi.fn(() =>
      Promise.reject(
        new Error(`Error invoking remote method 'project-actions:manage': ${refusal}`),
      ),
    )
    renderRead(read)

    await advance(5 * MINUTE_MS)

    expect(read).toHaveBeenCalledTimes(1)
  })

  it.each([
    'LocalSessionHostUnavailableError: The Session Host is not running.',
    'LocalSessionClientTimeoutError: The Session Host did not answer in time.',
    'LocalSessionHostConnectionClosedError: Local Session Host connection closed.',
    'GuiMachineConnectionLostError: The Session Host connection closed before "x" was answered.',
    'GuiMachineConnectionUnavailableError: "x" needs the Session Host, and this window is not connected to it.',
    'GuiSessionHostNotAttachedError: "x" needs the Session Host, and this window is not attached to it.',
    'LocalSessionHostUpgradePendingError: The existing Local Session Host is releasing ownership for a safe version handoff.',
    'GuiSessionCommandNotAttachedError: This window is not attached to the Session Host.',
    'GuiSessionHostClientChangedError: The Session Host client of this window changed during the call.',
    'GuiMachineRequestAbortedError: "x" was sent, and the Session Host may still run it: The operation was aborted due to timeout',
  ])('reads again a Host the window cannot reach yet (%s)', async (failure) => {
    const read = vi.fn(() =>
      Promise.reject(
        new Error(`Error invoking remote method 'project-actions:manage': ${failure}`),
      ),
    )
    renderRead(read)

    await advance(5 * SECOND_MS + FLUSH_MS)

    expect(read).toHaveBeenCalledTimes(2)
  })
})
