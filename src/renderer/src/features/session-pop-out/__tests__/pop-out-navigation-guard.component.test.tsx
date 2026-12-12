import { SessionId } from '@shared/types/brand'
import { act } from '@testing-library/react'
import { type ReactNode, useLayoutEffect } from 'react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { useChatStore } from '@/features/chat/state'
import { useDiffScopeStore } from '@/features/diff-panel'
import { createPopOutRouteGuard, installPopOutStoreGuard } from '../lib/pop-out-guards'
import { cancelPopOutNavigation } from '../lib/pop-out-redirect'
import {
  OTHER,
  POPPED_OUT,
  popOutApiMocks,
  recordCommits,
  renderWindowRouter,
  resetWindowState,
  StoreComposer,
} from './session-pop-out-router.test-harness'

const apiMocks: { current: object } = vi.hoisted(() => ({ current: {} }))
vi.mock('@/shared/lib/ipc', async () => ({
  api: (await import('@/test-utils/preload-api')).preloadApi(
    new Proxy({}, { get: (_target, name) => Reflect.get(apiMocks.current, name) }),
  ),
}))

let mocks: ReturnType<typeof popOutApiMocks>

/** What the pop-out shows: its store's Session, and the routed Session the outlet renders. */
function PopOutWindowShell({ outlet }: { readonly outlet: ReactNode }) {
  useLayoutEffect(() => installPopOutStoreGuard(POPPED_OUT), [])
  return (
    <>
      <StoreComposer />
      {outlet}
    </>
  )
}

/** The pop-out's root `beforeLoad` (`routes/-pop-out-window.ts`): the guard, then its redirect. */
function popOutBeforeLoad() {
  const guard = createPopOutRouteGuard(POPPED_OUT)
  return (input: Parameters<typeof guard>[0]) => {
    const back = guard(input)
    if (back !== undefined) cancelPopOutNavigation(POPPED_OUT, back)
  }
}

async function renderPopOut(initialPath = `/sessions/${POPPED_OUT}?branch=b`) {
  const view = await renderWindowRouter({
    initialPath,
    beforeLoad: popOutBeforeLoad(),
    shell: (outlet) => <PopOutWindowShell outlet={outlet} />,
  })
  await view.findByLabelText(`Composer for ${POPPED_OUT}`)
  return { ...view, commits: recordCommits(view.container) }
}

beforeEach(() => {
  mocks = popOutApiMocks()
  apiMocks.current = mocks
  resetWindowState(null)
  useDiffScopeStore.getState().removeThread(String(POPPED_OUT))
})

describe('the Session pop-out cancels a navigation away from its Session', () => {
  // Spec risk "The pop-out's navigation guard": nothing of the other location is committed.
  it('sends a link to another Session to the main window and commits nothing of it', async () => {
    const view = await renderPopOut()

    await act(() =>
      view.router.navigate({ to: '/sessions/$sessionId', params: { sessionId: OTHER } }),
    )

    expect(mocks.openInMainWindow).toHaveBeenCalledExactlyOnceWith({
      kind: 'open-session',
      sessionId: OTHER,
      search: '',
    })
    expect(view.router.state.location.href).toBe(`/sessions/${POPPED_OUT}?branch=b`)
    expect(view.commits.seen.filter((text) => text.includes(OTHER))).toEqual([])
    expect(mocks.returnSessionPopOut).not.toHaveBeenCalled()
  })

  // "Fork from here" selects the fork in the store, then navigates to it.
  it('refuses a Session selected before the navigation, and reads nothing of it', async () => {
    const view = await renderPopOut()
    mocks.getSessionDetail.mockClear()

    await act(async () => {
      useChatStore.getState().setActiveSession(OTHER)
      await view.router.navigate({ to: '/sessions/$sessionId', params: { sessionId: OTHER } })
    })

    expect(useChatStore.getState().activeSessionId).toBe(POPPED_OUT)
    expect(mocks.getSessionDetail).not.toHaveBeenCalled()
    expect(mocks.openInMainWindow).toHaveBeenCalledExactlyOnceWith({
      kind: 'open-session',
      sessionId: OTHER,
      search: '',
    })
    expect(view.commits.seen.filter((text) => text.includes(OTHER))).toEqual([])
  })

  it('starts no new session draft', async () => {
    await renderPopOut()

    act(() => useChatStore.getState().startDraftSession('/project'))

    expect(useChatStore.getState().draftSession).toBeNull()
    expect(useChatStore.getState().activeSessionId).toBe(POPPED_OUT)
  })

  // Decision 7: what the pop-out cannot show returns its Session with that thing open.
  it('returns its Session for a panel it cannot show, and stays as it was meanwhile', async () => {
    const view = await renderPopOut()

    await act(() =>
      view.router.navigate({
        to: '/sessions/$sessionId',
        params: { sessionId: POPPED_OUT },
        search: { branch: 'b', panel: 'diff' },
      }),
    )

    expect(mocks.returnSessionPopOut).toHaveBeenCalledExactlyOnceWith({
      sessionId: POPPED_OUT,
      search: '?branch=b&panel=diff',
    })
    expect(view.router.state.location.href).toBe(`/sessions/${POPPED_OUT}?branch=b`)
    expect(mocks.openInMainWindow).not.toHaveBeenCalled()
  })

  // "Open diff" on a turn picks the turn here; the main window has its own diff scope.
  it('takes the turn and file Open diff picked to the main window', async () => {
    const view = await renderPopOut()
    useDiffScopeStore.getState().selectTurn(String(POPPED_OUT), 'turn-2', 'src/a.ts')

    await act(() =>
      view.router.navigate({
        to: '/sessions/$sessionId',
        params: { sessionId: POPPED_OUT },
        search: { branch: 'b', panel: 'diff' },
      }),
    )

    expect(mocks.returnSessionPopOut).toHaveBeenCalledExactlyOnceWith({
      sessionId: POPPED_OUT,
      search: '?branch=b&panel=diff',
      reveal: { kind: 'turn-diff', turnId: 'turn-2', filePath: 'src/a.ts' },
    })
  })

  it('follows its own Session to another branch', async () => {
    const view = await renderPopOut()

    await act(() =>
      view.router.navigate({
        to: '/sessions/$sessionId',
        params: { sessionId: POPPED_OUT },
        search: { branch: 'c', node: 'n' },
      }),
    )

    expect(view.router.state.location.href).toBe(`/sessions/${POPPED_OUT}?branch=c&node=n`)
    expect(mocks.openInMainWindow).not.toHaveBeenCalled()
    expect(mocks.returnSessionPopOut).not.toHaveBeenCalled()
  })

  // A page that starts elsewhere goes to its own Session and sends the main window nowhere.
  it('goes to its own Session from any other starting location', async () => {
    const view = await renderPopOut('/settings/general')

    expect(view.router.state.location.pathname).toBe(`/sessions/${SessionId(POPPED_OUT)}`)
    expect(mocks.openInMainWindow).not.toHaveBeenCalled()
  })
})
