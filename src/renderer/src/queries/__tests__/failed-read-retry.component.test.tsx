import { SessionId, WorkingPath } from '@shared/types/brand'
import type { IpcInvokeChannel } from '@shared/types/ipc'
import { focusManager, useInfiniteQuery } from '@tanstack/react-query'
import { act } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { useChangeRequestPanelController } from '@/features/change-request-inspector/components/use-change-request-panel-controller'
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

/** A refusal waiting cannot heal: it answers the same until something changes. */
const LASTING_REFUSAL = 'This Session has no active Workspace.'

/** Refused once (by default while the Host stops), then answered. */
function refusedThenAnswered(
  mock: (typeof mocks)[keyof typeof mocks],
  channel: IpcInvokeChannel,
  value: unknown,
  refusal?: string,
) {
  mock.mockReset()
  mock.mockRejectedValueOnce(electronInvokeError(channel, refusal))
  mock.mockResolvedValue(value)
}

/** The window comes back: React Query reads a `visibilitychange` to visible as focus. */
async function windowRegainsFocus() {
  await act(async () => {
    focusManager.setFocused(false)
    focusManager.setFocused(true)
    await vi.advanceTimersByTimeAsync(FLUSH_MS)
  })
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
    focusManager.setFocused(undefined)
    vi.useRealTimers()
  })

  const cases = [
    {
      name: 'Outputs, Sources and change requests (the resource catalog)',
      arrange: (refusal?: string) =>
        refusedThenAnswered(
          mocks.listSessionResourcePage,
          'sessions:resources:page',
          {
            resources: [],
            total: 0,
            nextCursor: null,
            orderRevision: 'revision-1',
          },
          refusal,
        ),
      useHook: () => useSessionResourceCatalog(SESSION, 'outputs'),
    },
    {
      name: "the Summary's Hive section",
      arrange: (refusal?: string) =>
        refusedThenAnswered(
          mocks.listHiveSessionCatalogPage,
          'sessions:list-hive-page',
          {
            context: [],
            workers: [],
          },
          refusal,
        ),
      useHook: () => useInfiniteQuery(sessionHiveRelationsQueryOptions(SessionId(SESSION))),
    },
    {
      name: 'the Hive panel',
      arrange: (refusal?: string) =>
        refusedThenAnswered(
          mocks.listHiveTreeSessionCatalogPage,
          'sessions:list-hive-tree-page',
          {
            root: null,
            members: [],
            needsYouCount: 0,
          },
          refusal,
        ),
      useHook: () => useSessionHiveTreeQuery(SESSION),
    },
    {
      name: 'the change request panel',
      arrange: (refusal?: string) =>
        refusedThenAnswered(
          mocks.getChangeRequestPanel,
          'git:change-request:panel',
          {
            ok: false,
            message: 'Not found.',
          },
          refusal,
        ),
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

  it.each(cases)(
    '$name reads a refusal waiting cannot heal again when the window regains focus',
    async ({ arrange, useHook }) => {
      arrange(LASTING_REFUSAL)
      const { result } = renderHookWithQueryClient(useHook)
      await advance(5 * 60_000)
      expect(result.current.isError).toBe(true)

      await windowRegainsFocus()

      expect(result.current.isError).toBe(false)
      expect(result.current.isSuccess).toBe(true)
    },
  )

  it.each(cases)(
    '$name is not read on focus while it holds an answer',
    async ({ arrange, useHook }) => {
      arrange()
      const { result } = renderHookWithQueryClient(useHook)
      await advance(FAILED_READ_RETRY_MS + FLUSH_MS)
      expect(result.current.isSuccess).toBe(true)
      const reads = Object.values(mocks).reduce((total, mock) => total + mock.mock.calls.length, 0)

      await advance(5 * 60_000)
      await windowRegainsFocus()

      expect(Object.values(mocks).reduce((total, mock) => total + mock.mock.calls.length, 0)).toBe(
        reads,
      )
    },
  )
})
