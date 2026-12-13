import type { SessionPopOutState } from '@shared/types/session-pop-out'
import { act, screen, waitFor } from '@testing-library/react'
import type { ReactNode } from 'react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { useChatStore } from '@/features/chat/state'
import { useUIStore } from '@/shell/ui-store'
import { useMainWindowSessionPopOut } from '../hooks/useSessionPopOutGuards'
import { guardMainWindowNavigation } from '../lib/main-window-guards'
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

function MainWindowShell({ outlet }: { readonly outlet: ReactNode }) {
  useMainWindowSessionPopOut()
  return (
    <>
      <StoreComposer />
      {outlet}
    </>
  )
}

async function renderMainWindow(initialPath = '/') {
  return renderWindowRouter({
    initialPath,
    beforeLoad: guardMainWindowNavigation,
    shell: (outlet) => <MainWindowShell outlet={outlet} />,
  })
}

/** What a sidebar row does: select the Session, then navigate to it. */
function clickSidebarRow(router: Awaited<ReturnType<typeof renderMainWindow>>['router']) {
  useChatStore.getState().setActiveSession(POPPED_OUT)
  void router.navigate({ to: '/sessions/$sessionId', params: { sessionId: POPPED_OUT } })
}

beforeEach(() => {
  mocks = popOutApiMocks()
  mocks.getSessionPopOutState.mockResolvedValue({ sessionId: POPPED_OUT })
  apiMocks.current = mocks
  resetWindowState(POPPED_OUT)
})

describe('the main window with a Session popped out', () => {
  // Spec risk "The return guards": one Session never has two composers.
  it('never renders the popped-out Session until its pop-out has closed', async () => {
    const takeBack = Promise.withResolvers<SessionPopOutState>()
    mocks.takeBackSessionPopOut.mockReturnValueOnce(takeBack.promise)
    const view = await renderMainWindow()
    const commits = recordCommits(view.container)
    mocks.getSessionDetail.mockClear()

    act(() => clickSidebarRow(view.router))

    await waitFor(() =>
      expect(mocks.takeBackSessionPopOut).toHaveBeenCalledExactlyOnceWith({
        sessionId: POPPED_OUT,
      }),
    )
    // While the pop-out is still open: the previous screen, no selection and no read of it.
    expect(useChatStore.getState().activeSessionId).toBeNull()
    expect(screen.getByText('Home')).toBeTruthy()
    expect(mocks.getSessionDetail).not.toHaveBeenCalled()
    expect(commits.seen.filter((text) => text.includes(POPPED_OUT))).toEqual([])

    await act(async () => takeBack.resolve({ sessionId: null }))

    expect(await screen.findByLabelText(`Composer for ${POPPED_OUT}`)).toBeTruthy()
    commits.stop()
  })

  it('opens other Sessions at once, without asking the pop-out', async () => {
    const view = await renderMainWindow()

    act(() => {
      useChatStore.getState().setActiveSession(OTHER)
      void view.router.navigate({ to: '/sessions/$sessionId', params: { sessionId: OTHER } })
    })

    expect(await screen.findByLabelText(`Composer for ${OTHER}`)).toBeTruthy()
    expect(mocks.takeBackSessionPopOut).not.toHaveBeenCalled()
  })

  it('stays home and says so when the Session cannot be taken back', async () => {
    mocks.takeBackSessionPopOut.mockRejectedValueOnce(new Error('gone'))
    const view = await renderMainWindow()

    act(() => clickSidebarRow(view.router))

    await waitFor(() =>
      expect(useUIStore.getState().toastData?.message).toBe(
        'Could not bring this session back from its window.',
      ),
    )
    await waitFor(() => expect(view.router.state.location.pathname).toBe('/'))
    expect(view.queryByLabelText(`Composer for ${POPPED_OUT}`)).toBeNull()
  })
})
