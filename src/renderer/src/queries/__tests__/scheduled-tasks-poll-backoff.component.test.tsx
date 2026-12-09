import { useQuery } from '@tanstack/react-query'
import { act } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { invalidateSessionHostResyncQueries } from '@/shell/session-host-resync-queries'
import { electronInvokeError } from '@/test-utils/electron-invoke-error'
import { renderHookWithQueryClient } from '@/test-utils/query-test-utils'

const mocks = vi.hoisted(() => ({ executeScheduledTasks: vi.fn() }))
vi.mock('@/shared/lib/ipc', async () => ({
  api: (await import('@/test-utils/preload-api')).preloadApi(mocks),
}))

import { scheduledTasksListQueryOptions } from '../scheduled-tasks'

const SECOND_MS = 1_000
const MINUTE_MS = 60 * SECOND_MS
const LISTED = { effect: 'listed', tasks: [] }
/**
 * What the window receives for a Host it cannot reach: a killed Host's refused socket, and a
 * frozen Host's timeout (`gui-session-command-unreachable-host.unit.test.ts` pins both texts).
 */
const UNREACHABLE_TEXTS = [
  "Error invoking remote method 'scheduled-tasks:execute': LocalSessionHostSocketError: The Session Host could not be reached.",
  "Error invoking remote method 'scheduled-tasks:execute': LocalSessionClientTimeoutError: Timed out waiting for the Local Session Host.",
]
const UNREACHABLE = new Error(UNREACHABLE_TEXTS[0])

/** When each list read was made, in seconds after the first. */
const readAt: number[] = []
let startedAt = 0

async function advance(milliseconds: number) {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(milliseconds)
  })
}

function renderList() {
  return renderHookWithQueryClient(() => {
    const query = useQuery(scheduledTasksListQueryOptions())
    return { isError: query.isError, isSuccess: query.isSuccess }
  })
}

/*
 * QA round 5: with the Host unreachable, the Scheduled tasks list was read every 30 s for as long
 * as the window stayed open. It now backs off like the panel reads, never polling faster than its
 * own 30 s, and reads at once on the Host's resync.
 */
describe('Scheduled tasks list poll', () => {
  beforeEach(() => {
    vi.useFakeTimers({ shouldAdvanceTime: false })
    readAt.length = 0
    startedAt = Date.now()
    mocks.executeScheduledTasks.mockReset()
  })
  afterEach(() => {
    vi.useRealTimers()
  })

  function recordReads(answer: () => Promise<unknown>) {
    mocks.executeScheduledTasks.mockImplementation(() => {
      readAt.push(Math.round((Date.now() - startedAt) / SECOND_MS))
      return answer()
    })
  }

  it('polls every 30 s while the Host answers', async () => {
    recordReads(() => Promise.resolve(LISTED))
    renderList()

    await advance(2 * MINUTE_MS)

    expect(readAt).toEqual([0, 30, 60, 90, 120])
  })

  /* QA round 6 (F4): with the Host killed or frozen, the poll stopped after one failure. */
  it.each(UNREACHABLE_TEXTS)('backs off while the Host cannot be reached (%s)', async (text) => {
    recordReads(() => Promise.reject(new Error(text)))
    renderList()

    await advance(5 * MINUTE_MS)

    expect(readAt).toEqual([0, 30, 60, 90, 130, 190, 250])
  })

  it('stops polling a refusal waiting cannot heal', async () => {
    recordReads(() =>
      Promise.reject(
        electronInvokeError(
          'scheduled-tasks:execute',
          'Scheduled tasks are not available.',
          'Error',
        ),
      ),
    )
    renderList()

    await advance(5 * MINUTE_MS)

    expect(readAt).toEqual([0])
  })

  it('reads at once on the Host resync and polls every 30 s again', async () => {
    let hostBack = false
    recordReads(() => (hostBack ? Promise.resolve(LISTED) : Promise.reject(UNREACHABLE)))
    const { client, result } = renderList()
    await advance(3 * MINUTE_MS)
    expect(result.current.isError).toBe(true)
    const before = readAt.length

    hostBack = true
    await act(async () => {
      invalidateSessionHostResyncQueries(client)
      await vi.advanceTimersByTimeAsync(10)
    })
    expect(readAt).toHaveLength(before + 1)
    expect(result.current.isSuccess).toBe(true)

    await advance(MINUTE_MS)
    expect(readAt).toHaveLength(before + 3)
  })
})
