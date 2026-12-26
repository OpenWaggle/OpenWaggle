import type { ChangeRequestListQuery } from '@shared/types/change-request-page'
import { describe, expect, it, vi } from 'vitest'
import { createRendererQueryClient } from '@/queries/query-client'
import { renderHookWithQueryClient } from '@/test-utils/query-test-utils'
import { useReadHostPageUrls } from '../change-request-page'

vi.mock('@/shared/lib/ipc', async () => ({
  api: (await import('@/test-utils/preload-api')).preloadApi({}),
}))

const QUERY: ChangeRequestListQuery = { view: 'mine', state: 'open', filters: {} }

/*
 * `useReadHostPageUrls`'s `subscribe` reads only the query client, so the React Compiler keeps one
 * function for it while the list passes a new `queries` array and `shown` test on every render.
 * A `subscribe` that read either one would resubscribe to the query cache on each render.
 */

describe('the later pages a list reads', () => {
  it('subscribes to the query cache once across renders that pass new queries and a new test', () => {
    const client = createRendererQueryClient()
    const subscribe = vi.spyOn(client.getQueryCache(), 'subscribe')
    const props = () => ({ queries: [{ ...QUERY }], shown: (pageId: string) => pageId !== '' })
    // The list passes a new array and a new function on every render.
    const { rerender } = renderHookWithQueryClient(
      ({ queries, shown }) => useReadHostPageUrls(queries, shown),
      { client, initialProps: props() },
    )
    rerender(props())
    rerender(props())
    rerender(props())

    expect(subscribe).toHaveBeenCalledTimes(1)
  })
})
