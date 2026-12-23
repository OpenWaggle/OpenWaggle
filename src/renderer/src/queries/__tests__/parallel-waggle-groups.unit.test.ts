import type { ParallelWaggleGroupSummary } from '@shared/types/parallel-waggle'
import { QueryClient, QueryObserver } from '@tanstack/react-query'
import { describe, expect, it, vi } from 'vitest'
import {
  attempt,
  createGroup,
  GPT,
  OPUS,
} from '@/features/parallel-waggle/__tests__/parallel-waggle-groups.test-support'
import {
  applyParallelWaggleGroupEvent,
  parallelWaggleGroupsQueryOptions,
} from '../parallel-waggle-groups'
import { queryKeys } from '../query-keys'

const mocks = vi.hoisted(() => ({ listParallelWaggleGroups: vi.fn() }))

vi.mock('@/shared/lib/ipc', () => ({
  api: { listParallelWaggleGroups: mocks.listParallelWaggleGroups },
}))

function deferred<T>() {
  let resolve: (value: T) => void = () => undefined
  const promise = new Promise<T>((done) => {
    resolve = done
  })
  return { promise, resolve }
}

const STALE = createGroup({ title: 'Stale', updatedAt: 2_000 })
const FRESH = createGroup({
  title: 'Fresh',
  updatedAt: 3_000,
  members: [attempt('a1', OPUS, 0), attempt('a2', GPT, 1)],
})

describe('applyParallelWaggleGroupEvent', () => {
  it('puts a published group in the cached list, replaced where it is', () => {
    const client = new QueryClient()
    client.setQueryData<ParallelWaggleGroupSummary[]>(queryKeys.parallelWaggleGroups, [STALE])

    applyParallelWaggleGroupEvent(client, { type: 'upserted', group: FRESH })

    expect(client.getQueryData(queryKeys.parallelWaggleGroups)).toEqual([FRESH])
  })

  it('removes a group the Host dropped', () => {
    const client = new QueryClient()
    client.setQueryData<ParallelWaggleGroupSummary[]>(queryKeys.parallelWaggleGroups, [STALE])

    applyParallelWaggleGroupEvent(client, {
      type: 'removed',
      groupId: STALE.id,
      reason: 'archived',
    })

    expect(client.getQueryData(queryKeys.parallelWaggleGroups)).toEqual([])
  })

  it('does not let a list read that started before the event overwrite it', async () => {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
    const older = deferred<ParallelWaggleGroupSummary[]>()
    mocks.listParallelWaggleGroups.mockReset()
    mocks.listParallelWaggleGroups.mockReturnValueOnce(older.promise)
    mocks.listParallelWaggleGroups.mockResolvedValue([FRESH])
    // A mounted list (the sidebar) observes the query, so it is read again when invalidated.
    const observer = new QueryObserver(client, parallelWaggleGroupsQueryOptions)
    const unsubscribe = observer.subscribe(() => undefined)
    expect(mocks.listParallelWaggleGroups).toHaveBeenCalledTimes(1)

    applyParallelWaggleGroupEvent(client, { type: 'upserted', group: FRESH })
    // The event shows at once: cancelling the read after it would revert to the state before it.
    expect(client.getQueryData(queryKeys.parallelWaggleGroups)).toEqual([FRESH])
    older.resolve([STALE])

    await vi.waitFor(() => expect(mocks.listParallelWaggleGroups).toHaveBeenCalledTimes(2))
    await vi.waitFor(() =>
      expect(client.getQueryData(queryKeys.parallelWaggleGroups)).toEqual([FRESH]),
    )
    unsubscribe()
  })
})
