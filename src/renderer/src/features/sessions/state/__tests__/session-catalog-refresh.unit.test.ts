import { SessionId } from '@shared/types/brand'
import type { SessionSummary } from '@shared/types/session'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { useSessionStore } from '../session-store'

const apiMocks = vi.hoisted(() => ({
  listHiveSessionCatalogPage: vi.fn(),
  listPinnedSessions: vi.fn(),
  listSessionCatalogPage: vi.fn(),
  listSessionsByIds: vi.fn(),
}))

vi.mock('@/shared/lib/ipc', () => ({ api: apiMocks }))

function summary(id: string, title = id) {
  return {
    id: SessionId(id),
    title,
    projectPath: null,
    createdAt: 1,
    updatedAt: 2,
  } satisfies SessionSummary
}

function deferred<T>() {
  let resolve: (value: T) => void = () => undefined
  const promise = new Promise<T>((promiseResolve) => {
    resolve = promiseResolve
  })
  return { promise, resolve }
}

function resetStore() {
  useSessionStore.setState({
    ...useSessionStore.getInitialState(),
    sessions: [],
    archivedSessions: [],
    hiveSessions: [],
    hiveContextSessionId: null,
    sessionsNextCursor: null,
    hiveWorkersNextCursor: null,
    sessionsLoadingMore: false,
  })
}

describe('Session catalog targeted refresh', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    apiMocks.listPinnedSessions.mockResolvedValue([])
    apiMocks.listSessionsByIds.mockResolvedValue([])
    apiMocks.listHiveSessionCatalogPage.mockResolvedValue({ context: [], workers: [] })
    resetStore()
  })

  it('preserves already loaded pages while refreshing changed Sessions', async () => {
    apiMocks.listSessionCatalogPage.mockImplementation(
      async (archived: boolean, _limit: number, cursor?: string) => {
        if (archived) return { sessions: [] }
        return cursor
          ? { sessions: [summary('older')] }
          : { sessions: [summary('newest')], nextCursor: 'next' }
      },
    )
    await useSessionStore.getState().loadSessions()
    await useSessionStore.getState().loadMoreSessions()
    apiMocks.listSessionsByIds.mockResolvedValue([summary('newest', 'Updated title')])

    await useSessionStore.getState().refreshCatalogSessions([SessionId('newest')])

    expect(useSessionStore.getState().sessions.map((session) => session.id)).toEqual([
      'older',
      'newest',
    ])
    expect(useSessionStore.getState().sessions.at(-1)?.title).toBe('Updated title')
  })

  it('keeps every loaded page and the exhausted cursor across a full catalog reload', async () => {
    // A reload used to read the first page alone: it dropped the older pages and brought the
    // first page's cursor back, so "Load more sessions" reappeared after the catalog was exhausted.
    apiMocks.listSessionCatalogPage.mockImplementation(
      async (archived: boolean, _limit: number, cursor?: string) => {
        if (archived) return { sessions: [] }
        return cursor
          ? { sessions: [summary('older')] }
          : { sessions: [summary('newest')], nextCursor: 'next' }
      },
    )
    await useSessionStore.getState().loadSessions()
    await useSessionStore.getState().loadMoreSessions()
    expect(useSessionStore.getState().sessionsNextCursor).toBeNull()

    await useSessionStore.getState().loadSessions()

    expect(useSessionStore.getState().sessionsNextCursor).toBeNull()
    expect(useSessionStore.getState().sessions.map((session) => session.id)).toEqual([
      'newest',
      'older',
    ])
  })

  it('keeps a Worker read by id across a full reload, since the page lists none', async () => {
    const openWorker = {
      ...summary('open-worker'),
      lineage: {
        role: 'worker' as const,
        parentSessionId: SessionId('queen'),
        hiveRootSessionId: SessionId('queen'),
        directWorkerCount: 0,
        activeDirectWorkerCount: 0,
      },
    }
    apiMocks.listSessionCatalogPage.mockImplementation(async (archived: boolean) =>
      archived ? { sessions: [] } : { sessions: [summary('queen')] },
    )
    const archivedWorker = { ...openWorker, id: SessionId('archived-worker'), archived: true }
    apiMocks.listSessionsByIds.mockResolvedValue([openWorker, archivedWorker])
    await useSessionStore
      .getState()
      .refreshCatalogSessions([SessionId('open-worker'), SessionId('archived-worker')])

    await useSessionStore.getState().loadSessions()

    expect(useSessionStore.getState().sessions.map((session) => session.id)).toEqual([
      'queen',
      'open-worker',
    ])
    expect(useSessionStore.getState().archivedSessions).toEqual([archivedWorker])
  })

  it('reads an open Worker again when its tree refreshes, since the page never does', async () => {
    const openWorker = {
      ...summary('open-worker', 'Old title'),
      lineage: {
        role: 'worker' as const,
        parentSessionId: SessionId('queen'),
        directWorkerCount: 0,
        activeDirectWorkerCount: 0,
      },
    }
    apiMocks.listSessionCatalogPage.mockImplementation(async (archived: boolean) =>
      archived ? { sessions: [] } : { sessions: [summary('queen')] },
    )
    apiMocks.listSessionsByIds.mockResolvedValue([openWorker])
    await useSessionStore.getState().refreshCatalogSessions([SessionId('open-worker')])
    apiMocks.listSessionsByIds.mockResolvedValue([{ ...openWorker, title: 'New title' }])
    const refreshSessionTree = useSessionStore.getState().refreshSessionTree
    useSessionStore.setState({ refreshSessionTree: async () => undefined })

    try {
      await useSessionStore.getState().refreshSessionsAndTree(SessionId('open-worker'))
    } finally {
      useSessionStore.setState({ refreshSessionTree })
    }

    expect(useSessionStore.getState().sessions.at(-1)?.title).toBe('New title')
  })

  it('releases load-more state when a refresh replaces its cursor', async () => {
    let resolveStalePage: (value: { sessions: readonly SessionSummary[] }) => void = () => undefined
    const stalePage = new Promise<{ sessions: readonly SessionSummary[] }>((resolve) => {
      resolveStalePage = resolve
    })
    apiMocks.listSessionCatalogPage.mockImplementation(
      async (archived: boolean, _limit: number, cursor?: string) => {
        if (archived) return { sessions: [] }
        if (cursor === 'stale') return stalePage
        return { sessions: [summary('first')], nextCursor: 'stale' }
      },
    )
    await useSessionStore.getState().loadSessions()
    const staleLoad = useSessionStore.getState().loadMoreSessions()
    apiMocks.listSessionCatalogPage.mockImplementation(
      async (archived: boolean, _limit: number, cursor?: string) => {
        if (archived) return { sessions: [] }
        return cursor === 'replacement'
          ? { sessions: [summary('replacement-page')] }
          : { sessions: [summary('refreshed')], nextCursor: 'replacement' }
      },
    )
    await useSessionStore.getState().loadSessions()
    resolveStalePage({ sessions: [summary('stale-page')] })
    await staleLoad

    expect(useSessionStore.getState().sessionsLoadingMore).toBe(false)
    await useSessionStore.getState().loadMoreSessions()
    expect(useSessionStore.getState().sessions.map((session) => session.id)).toEqual([
      'refreshed',
      'replacement-page',
    ])
  })

  it('refreshes the focused Hive when an external Worker arrives', async () => {
    const independent = {
      ...summary('queen'),
      lineage: { role: 'independent' as const, directWorkerCount: 0, activeDirectWorkerCount: 0 },
    }
    const queen = {
      ...summary('queen'),
      lineage: { role: 'queen' as const, directWorkerCount: 1, activeDirectWorkerCount: 1 },
    }
    const worker = {
      ...summary('worker'),
      lineage: {
        role: 'worker' as const,
        parentSessionId: SessionId('queen'),
        hiveRootSessionId: SessionId('queen'),
        directWorkerCount: 0,
        activeDirectWorkerCount: 0,
      },
    }
    apiMocks.listHiveSessionCatalogPage
      .mockResolvedValueOnce({ context: [independent], workers: [] })
      .mockResolvedValueOnce({ context: [queen], workers: [worker] })
    apiMocks.listSessionsByIds.mockResolvedValue([worker])
    await useSessionStore.getState().loadHiveSessions(SessionId('queen'))

    await useSessionStore.getState().refreshCatalogSessions([SessionId('worker')])

    expect(apiMocks.listHiveSessionCatalogPage).toHaveBeenCalledTimes(2)
    expect(useSessionStore.getState().hiveSessions).toEqual([queen, worker])
  })

  it('refreshes the focused Hive when a deleted Worker no longer has a summary', async () => {
    const queenBeforeDeletion = {
      ...summary('queen'),
      lineage: { role: 'queen' as const, directWorkerCount: 1, activeDirectWorkerCount: 0 },
    }
    const queenAfterDeletion = {
      ...summary('queen'),
      lineage: { role: 'independent' as const, directWorkerCount: 0, activeDirectWorkerCount: 0 },
    }
    const deletedWorker = {
      ...summary('worker'),
      archived: true,
      lineage: {
        role: 'worker' as const,
        parentSessionId: SessionId('queen'),
        hiveRootSessionId: SessionId('queen'),
        directWorkerCount: 0,
        activeDirectWorkerCount: 0,
      },
    }
    apiMocks.listHiveSessionCatalogPage
      .mockResolvedValueOnce({ context: [queenBeforeDeletion], workers: [deletedWorker] })
      .mockResolvedValueOnce({ context: [queenAfterDeletion], workers: [] })
    apiMocks.listSessionsByIds.mockResolvedValue([])
    await useSessionStore.getState().loadHiveSessions(SessionId('queen'))

    await useSessionStore.getState().refreshCatalogSessions([SessionId('worker')])

    expect(apiMocks.listHiveSessionCatalogPage).toHaveBeenCalledTimes(2)
    expect(useSessionStore.getState().hiveSessions).toEqual([queenAfterDeletion])
  })

  it('preserves a targeted refresh that completes before an older full catalog load', async () => {
    const staleActive = deferred<{ sessions: readonly SessionSummary[]; nextCursor?: string }>()
    apiMocks.listSessionCatalogPage.mockImplementation(async (archived: boolean) => {
      if (archived) return { sessions: [] }
      return staleActive.promise
    })
    useSessionStore.setState({ sessions: [summary('raced', 'Original')] })

    const fullLoad = useSessionStore.getState().loadSessions()
    apiMocks.listSessionsByIds.mockResolvedValue([summary('raced', 'Fresh event title')])
    await useSessionStore.getState().refreshCatalogSessions([SessionId('raced')])
    staleActive.resolve({ sessions: [summary('raced', 'Stale full-load title')] })
    await fullLoad

    expect(useSessionStore.getState().sessions).toEqual([summary('raced', 'Fresh event title')])
  })

  it('discards an older targeted response for the same Session', async () => {
    const older = deferred<readonly SessionSummary[]>()
    apiMocks.listSessionsByIds
      .mockReturnValueOnce(older.promise)
      .mockResolvedValueOnce([summary('raced-target', 'Newest title')])

    const olderRefresh = useSessionStore
      .getState()
      .refreshCatalogSessions([SessionId('raced-target')])
    await useSessionStore.getState().refreshCatalogSessions([SessionId('raced-target')])
    older.resolve([summary('raced-target', 'Older title')])
    await olderRefresh

    expect(useSessionStore.getState().sessions).toEqual([summary('raced-target', 'Newest title')])
  })

  it('requests the next page of ids only after the previous page answered', async () => {
    const ids = Array.from({ length: 101 }, (_value, index) => SessionId(`many-${String(index)}`))
    const firstPage = deferred<SessionSummary[]>()
    apiMocks.listSessionsByIds
      .mockReturnValueOnce(firstPage.promise)
      .mockResolvedValueOnce([summary('many-100')])

    const refresh = useSessionStore.getState().refreshCatalogSessions(ids)
    await Promise.resolve()
    // The Session Host reads these on one SQLite connection, so pages go one at a time.
    expect(apiMocks.listSessionsByIds).toHaveBeenCalledTimes(1)
    firstPage.resolve([summary('many-0')])
    await refresh

    expect(apiMocks.listSessionsByIds.mock.calls.map(([batch]) => batch.length)).toEqual([100, 1])
    expect(
      useSessionStore
        .getState()
        .sessions.map((session) => session.id)
        .sort(),
    ).toEqual(['many-0', 'many-100'])
  })

  it('settles a failed targeted refresh instead of floating its rejection', async () => {
    // The Session Host refresh fires this action with `void`, so a rejection used to surface as
    // an unhandled renderer rejection (Sentry issues OPENWAGGLE-6 and OPENWAGGLE-7).
    apiMocks.listSessionsByIds
      .mockRejectedValueOnce(new Error('connect ECONNREFUSED 127.0.0.1:443'))
      .mockResolvedValueOnce([summary('recovered', 'Fresh event title')])

    const failed = useSessionStore.getState().refreshCatalogSessions([SessionId('recovered')])
    await expect(failed).resolves.toBeUndefined()

    // The failed refresh released its targeted-operation guard, so a later one still hydrates.
    await useSessionStore.getState().refreshCatalogSessions([SessionId('recovered')])
    expect(useSessionStore.getState().sessions).toEqual([summary('recovered', 'Fresh event title')])
  })
})
