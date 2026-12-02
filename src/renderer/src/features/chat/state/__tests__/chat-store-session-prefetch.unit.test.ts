import { MessageId, SessionId } from '@shared/types/brand'
import type { SessionDetail } from '@shared/types/session'
import { DEFAULT_SETTINGS } from '@shared/types/settings'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { useSessionStore } from '@/features/sessions/state'
import { usePreferencesStore } from '@/features/settings/state'
import { useChatStore } from '../chat-store'

const mockApi = vi.hoisted(() => ({
  getSessionDetail: vi.fn(),
  getSessionTree: vi.fn(async () => null),
  listSessionCatalogPage: vi.fn(async () => ({ sessions: [] })),
  listPinnedSessions: vi.fn(async () => []),
  listSessionsByIds: vi.fn(async () => []),
  unregisterBrowserPreviewOwner: vi.fn(async () => undefined),
}))

vi.mock('@/shared/lib/ipc', () => ({ api: mockApi }))

/*
 * The bounds of the Session details read ahead of an open (#547): at most 16 that nobody opened,
 * the oldest dropped first, and an open shares only a read nothing has overtaken.
 */

const MAX_PREFETCHED_SESSION_DETAILS = 16

function detail(id: SessionId, title = String(id)) {
  return {
    id,
    title,
    projectPath: '/p',
    createdAt: 1,
    updatedAt: 2,
    messages: [{ id: MessageId(`${id}-m`), role: 'user' as const, parts: [], createdAt: 1 }],
  } satisfies SessionDetail
}

function deferred<T>() {
  let resolve: (value: T) => void = () => {}
  const promise = new Promise<T>((settle) => {
    resolve = settle
  })
  return { promise, resolve }
}

async function settle() {
  for (let index = 0; index < 5; index += 1) await new Promise((resolve) => setTimeout(resolve))
}

function ids(prefix: string, count: number) {
  return Array.from({ length: count }, (_, index) => SessionId(`${prefix}-${index}`))
}

async function prefetchAll(sessionIds: readonly SessionId[]) {
  for (const id of sessionIds) useChatStore.getState().prefetchSessionDetail(id)
  await settle()
}

const cached = (id: SessionId) => useChatStore.getState().sessionById.has(id)

describe('Session details read ahead of an open', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mockApi.getSessionDetail.mockImplementation(async (id: SessionId) => detail(id))
    usePreferencesStore.setState({ settings: { ...DEFAULT_SETTINGS, projectPath: '/p' } })
    useChatStore.setState({
      sessions: [],
      sessionById: new Map(),
      missingSessionIds: new Set(),
      draftSession: null,
      activeSessionId: null,
      activeSession: null,
      error: null,
    })
    useSessionStore.setState({ activeSessionTree: null, activeWorkspace: null, draftBranch: null })
  })

  it('keeps 16 details nobody opened, dropping the oldest first', async () => {
    const [oldest = SessionId('none'), ...newer] = ids('evict', MAX_PREFETCHED_SESSION_DETAILS + 1)

    await prefetchAll([oldest, ...newer])

    expect(cached(oldest)).toBe(false)
    expect(newer.every(cached)).toBe(true)
  })

  it('keeps an opened Session’s detail however many details are read ahead after it', async () => {
    const opened = SessionId('kept-opened')
    await prefetchAll([opened])
    useChatStore.getState().setActiveSession(opened)
    useChatStore.getState().setActiveSession(SessionId('kept-next'))
    await settle()

    await prefetchAll(ids('kept-after', MAX_PREFETCHED_SESSION_DETAILS + 1))

    expect(cached(opened)).toBe(true)
  })

  // An open joined a read ahead that a later refresh had overtaken, and showed the older detail.
  it('opens with a read of its own once a later read of the Session started', async () => {
    const id = SessionId('join-overtaken')
    const ahead = deferred<SessionDetail>()
    const refresh = deferred<SessionDetail>()
    const open = deferred<SessionDetail>()
    mockApi.getSessionDetail
      .mockReturnValueOnce(ahead.promise)
      .mockReturnValueOnce(refresh.promise)
      .mockReturnValueOnce(open.promise)

    useChatStore.getState().prefetchSessionDetail(id)
    await Promise.resolve()
    void useChatStore.getState().refreshSession(id)
    useChatStore.getState().setActiveSession(id)
    ahead.resolve(detail(id, 'read ahead'))
    refresh.resolve(detail(id, 'refreshed'))
    open.resolve(detail(id, 'opened'))
    await settle()

    expect(mockApi.getSessionDetail).toHaveBeenCalledTimes(3)
    expect(useChatStore.getState().activeSession?.title).toBe('opened')
  })
})
