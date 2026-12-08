import { SessionId, WorkingPath } from '@shared/types/brand'
import type { IpcInvokeChannel } from '@shared/types/ipc'
import { useInfiniteQuery } from '@tanstack/react-query'
import { act } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { useChangeRequestPanelController } from '@/features/session-summary/components/use-change-request-panel-controller'
import { useSessionResourceCatalog } from '@/features/session-summary/hooks/useSessionResourceCatalog'
import { electronInvokeError } from '@/test-utils/electron-invoke-error'
import { renderHookWithQueryClient } from '@/test-utils/query-test-utils'
import { FAILED_READ_RETRY_MS } from '../failed-read-retry'
import { sessionHiveRelationsQueryOptions } from '../session-hive-relations'
import { useSessionHiveTreeQuery } from '../session-hive-tree'

const mocks = vi.hoisted(() => ({
  listSessionResourcePage: vi.fn(),
  listHiveSessionCatalogPage: vi.fn(),
  listHiveTreeSessionCatalogPage: vi.fn(),
  getChangeRequestPanel: vi.fn(),
}))
vi.mock('@/shared/lib/ipc', async () => ({
  api: (await import('@/test-utils/preload-api')).preloadApi(mocks),
}))

const SESSION = 'session-1'
const FLUSH_MS = 50

/** Refused while the Host stops, answered once it is back. */
function refusedThenAnswered(
  mock: (typeof mocks)[keyof typeof mocks],
  channel: IpcInvokeChannel,
  value: unknown,
) {
  mock.mockReset()
  mock.mockRejectedValueOnce(electronInvokeError(channel))
  mock.mockResolvedValue(value)
}

async function advance(milliseconds: number) {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(milliseconds)
  })
}

/*
 * QA round 2, finding 3: a Session Summary or side panel read refused while the Host stopped
 * kept its failure until something mounted it again. Each one now reads again by itself.
 */
describe('panel reads the stopping Session Host refused', () => {
  beforeEach(() => {
    vi.useFakeTimers({ shouldAdvanceTime: false })
  })
  afterEach(() => {
    vi.useRealTimers()
  })

  const cases = [
    {
      name: 'Outputs, Sources and change requests (the resource catalog)',
      arrange: () =>
        refusedThenAnswered(mocks.listSessionResourcePage, 'sessions:resources:page', {
          resources: [],
          total: 0,
          nextCursor: null,
          orderRevision: 'revision-1',
        }),
      useHook: () => useSessionResourceCatalog(SESSION, 'outputs'),
    },
    {
      name: "the Summary's Hive section",
      arrange: () =>
        refusedThenAnswered(mocks.listHiveSessionCatalogPage, 'sessions:list-hive-page', {
          context: [],
          workers: [],
        }),
      useHook: () => useInfiniteQuery(sessionHiveRelationsQueryOptions(SessionId(SESSION))),
    },
    {
      name: 'the Hive panel',
      arrange: () =>
        refusedThenAnswered(mocks.listHiveTreeSessionCatalogPage, 'sessions:list-hive-tree-page', {
          root: null,
          members: [],
          needsYouCount: 0,
        }),
      useHook: () => useSessionHiveTreeQuery(SESSION),
    },
    {
      name: 'the change request panel',
      arrange: () =>
        refusedThenAnswered(mocks.getChangeRequestPanel, 'git:change-request:panel', {
          ok: false,
          message: 'Not found.',
        }),
      useHook: () => {
        const { query } = useChangeRequestPanelController({
          sessionId: SESSION,
          workingPath: WorkingPath('/project'),
          requestUrl: 'https://example.test/pull/1',
          open: true,
        })
        // Read during render, so React Query re-renders when they change.
        return { isError: query.isError, isSuccess: query.isSuccess }
      },
    },
  ] as const

  it.each(cases)('$name reads again by itself', async ({ arrange, useHook }) => {
    arrange()
    const { result } = renderHookWithQueryClient(useHook)
    await advance(FLUSH_MS)
    expect(result.current.isError).toBe(true)

    await advance(FAILED_READ_RETRY_MS)

    expect(result.current.isError).toBe(false)
    expect(result.current.isSuccess).toBe(true)
  })
})
