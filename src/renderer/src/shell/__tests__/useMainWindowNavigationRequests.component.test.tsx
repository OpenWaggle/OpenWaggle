import { SessionId } from '@shared/types/brand'
import type { SessionDetail } from '@shared/types/session'
import type { MainWindowNavigationRequest } from '@shared/types/session-pop-out'
import { act } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { buildPendingSessionDraftContextKey } from '@/features/composer/lib'
import { useComposerStore } from '@/features/composer/state'
import { useChatStore } from '@/features/chat/state'
import { useDiffScopeStore } from '@/features/diff-panel'
import { useSessionStore } from '@/features/sessions/state'
import { usePreferencesStore } from '@/features/settings/state'
import { renderInMemoryRouter } from '@/test-utils/memory-router'
import { takeSessionOpenReveal } from '../session-open-reveal'
import { useMainWindowNavigationRequests } from '../useMainWindowNavigationRequests'

/*
 * Only the preload is replaced: the router, the chat, composer and preferences stores are the real
 * ones, so each case asserts where the main window went and what it selected.
 */
const mocks = vi.hoisted(() => {
  const listener: { current: (() => void) | null } = { current: null }
  const requests: MainWindowNavigationRequest[] = []
  return {
    listener,
    requests,
    take: vi.fn(async () => requests.shift() ?? null),
    takeReturnedSessionDrafts: vi.fn(async () => []),
    updateSettings: vi.fn(async () => ({ ok: true })),
  }
})

vi.mock('@/shared/lib/ipc', async () => ({
  api: (await import('@/test-utils/preload-api')).preloadApi({
    takeMainWindowNavigationRequest: mocks.take,
    onMainWindowNavigationRequested: (listener: () => void) => {
      mocks.listener.current = listener
      return () => undefined
    },
    takeReturnedSessionDrafts: mocks.takeReturnedSessionDrafts,
    getSessionDetail: async (id: string) => sessionDetail(id),
    listSessionCatalogPage: async () => ({ sessions: [] }),
    listPinnedSessions: async () => [],
    updateSettings: mocks.updateSettings,
    getGitStatus: async () => null,
    listGitBranches: async () => ({ currentBranch: 'main', branches: [] }),
  }),
}))

function sessionDetail(id: string) {
  const detail: SessionDetail = {
    id: SessionId(id),
    title: id,
    projectPath: '/repo',
    messages: [],
    createdAt: 1,
    updatedAt: 1,
  }
  return detail
}

function Probe() {
  useMainWindowNavigationRequests()
  return null
}

function renderMainWindow() {
  return renderInMemoryRouter(<Probe />, '/sessions/shown')
}

beforeEach(() => {
  mocks.listener.current = null
  mocks.requests.length = 0
  mocks.take.mockClear()
  mocks.takeReturnedSessionDrafts.mockClear()
  mocks.updateSettings.mockClear()
  usePreferencesStore.setState({ ...usePreferencesStore.getInitialState(), isLoaded: true }, true)
  useChatStore.setState(useChatStore.getInitialState(), true)
  useSessionStore.setState(useSessionStore.getInitialState(), true)
  useComposerStore.setState(useComposerStore.getInitialState(), true)
})

describe('the main window acts on what the pop-out asked of it', () => {
  it('opens a Session asked for before it loaded, with its query, once across a remount', async () => {
    mocks.requests.push({
      kind: 'open-session',
      sessionId: SessionId('asked'),
      search: '?branch=b&panel=diff',
    })

    const view = await renderMainWindow()

    await vi.waitFor(() =>
      expect(view.router.state.location.href).toBe('/sessions/asked?branch=b&panel=diff'),
    )
    expect(useChatStore.getState().activeSessionId).toBe('asked')
    expect(view.router.history.length).toBe(2)
    // Drafts a closed pop-out gave back are filed before the Session opens.
    expect(mocks.takeReturnedSessionDrafts).toHaveBeenCalled()

    // A remounted main window pulls again and finds nothing: the request was taken once.
    view.unmount()
    const pulls = mocks.take.mock.calls.length
    const again = await renderMainWindow()
    await vi.waitFor(() => expect(mocks.take.mock.calls.length).toBe(pulls + 1))
    expect(again.router.state.location.href).toBe('/sessions/shown')
    expect(again.router.history.length).toBe(1)
  })

  // One request that throws used to end the pull, leaving the later ones.
  it('acts on the later requests when one of them fails', async () => {
    const setActiveSession = useChatStore.getState().setActiveSession
    useChatStore.setState({
      setActiveSession: (sessionId) => {
        if (sessionId === 'broken') throw new Error('cannot open')
        setActiveSession(sessionId)
      },
    })
    mocks.requests.push(
      { kind: 'open-session', sessionId: SessionId('broken'), search: '' },
      { kind: 'location', href: '/settings/general' },
    )

    const view = await renderMainWindow()

    await vi.waitFor(() => expect(view.router.state.location.pathname).toBe('/settings/general'))
    expect(mocks.requests).toEqual([])
  })

  it('pulls again when the main process says a request is waiting', async () => {
    const view = await renderMainWindow()
    await vi.waitFor(() => expect(mocks.listener.current).not.toBeNull())

    mocks.requests.push({ kind: 'location', href: '/settings/general' })
    act(() => mocks.listener.current?.())

    await vi.waitFor(() => expect(view.router.state.location.pathname).toBe('/settings/general'))
  })

  // The pop-out was on a draft branch ("Branch from message").
  it('opens the draft branch the pop-out was on once the Session is open', async () => {
    mocks.requests.push({
      kind: 'open-session',
      sessionId: SessionId('asked'),
      search: '?node=n2',
      draftBranchSourceNodeId: 'n1',
    })

    const view = await renderMainWindow()

    await vi.waitFor(() =>
      expect(useSessionStore.getState().draftBranch).toEqual({
        sessionId: 'asked',
        sourceNodeId: 'n1',
      }),
    )
    expect(view.router.state.location.href).toBe('/sessions/asked?node=n2')
  })

  // Open diff in the pop-out lands on its turn and file here.
  it('picks the turn and file before it opens the diff panel', async () => {
    mocks.requests.push({
      kind: 'open-session',
      sessionId: SessionId('asked'),
      search: '?panel=diff',
      reveal: { kind: 'turn-diff', turnId: 'turn-2', filePath: 'src/a.ts' },
    })

    const view = await renderMainWindow()

    await vi.waitFor(() =>
      expect(view.router.state.location.href).toBe('/sessions/asked?panel=diff'),
    )
    expect(useDiffScopeStore.getState().byThreadKey.asked).toMatchObject({
      kind: 'turn',
      turnId: 'turn-2',
      filePath: 'src/a.ts',
    })
    expect(takeSessionOpenReveal('asked')).toBeNull()
  })

  // A panel or the Terminal the pop-out cannot show waits until the Session has opened here.
  it('keeps what else the pop-out asked to see for when the Session has opened', async () => {
    mocks.requests.push({
      kind: 'open-session',
      sessionId: SessionId('asked'),
      search: '',
      reveal: { kind: 'terminal' },
    })

    const view = await renderMainWindow()

    await vi.waitFor(() => expect(view.router.state.location.pathname).toBe('/sessions/asked'))
    expect(takeSessionOpenReveal('shown')).toBeNull()
    expect(takeSessionOpenReveal('asked')).toEqual({ kind: 'terminal' })
    expect(takeSessionOpenReveal('asked')).toBeNull()
  })

  // The pop-out asked while the main window was closed. A freshly opened one pulls only once its
  // Settings have loaded, and the reveal waits for the Session.
  it('acts on a request in a freshly opened main window once its Settings have loaded', async () => {
    usePreferencesStore.setState({ isLoaded: false })
    mocks.requests.push({
      kind: 'open-session',
      sessionId: SessionId('asked'),
      search: '',
      reveal: { kind: 'panel' },
    })

    const view = await renderMainWindow()
    expect(mocks.take).not.toHaveBeenCalled()
    expect(view.router.state.location.pathname).toBe('/sessions/shown')

    act(() => usePreferencesStore.setState({ isLoaded: true }))
    await vi.waitFor(() => expect(view.router.state.location.pathname).toBe('/sessions/asked'))
    expect(takeSessionOpenReveal('asked')).toEqual({ kind: 'panel' })
  })

  it("opens a fork with the text drafted in the pop-out in the fork's composer", async () => {
    mocks.requests.push({
      kind: 'open-session',
      sessionId: SessionId('fork'),
      search: '',
      draftText: 'Retry me',
    })

    const view = await renderMainWindow()

    await vi.waitFor(() => expect(view.router.state.location.pathname).toBe('/sessions/fork'))
    expect(useChatStore.getState().activeSessionId).toBe('fork')
    expect(useComposerStore.getState()).toMatchObject({
      activeDraftContextKey: buildPendingSessionDraftContextKey(SessionId('fork')),
      input: 'Retry me',
    })
  })

  it('starts a new session in the project picked in the pop-out, as the sidebar does', async () => {
    mocks.requests.push({ kind: 'new-session', projectPath: '/picked' })

    const view = await renderMainWindow()

    await vi.waitFor(() => expect(view.router.state.location.pathname).toBe('/'))
    expect(useChatStore.getState().draftSession).toEqual(
      expect.objectContaining({ projectPath: '/picked' }),
    )
    await vi.waitFor(() =>
      expect(mocks.updateSettings).toHaveBeenCalledWith(
        expect.objectContaining({ projectPath: '/picked' }),
      ),
    )
  })
})
