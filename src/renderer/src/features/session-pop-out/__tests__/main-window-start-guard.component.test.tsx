import { useChatStore } from '@/features/chat/state'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { useMainWindowSessionPopOut } from '../hooks/useSessionPopOutGuards'
import { guardMainWindowNavigation } from '../lib/main-window-guards'
import { useSessionPopOutStore } from '../state/session-pop-out-store'
import {
  OTHER,
  POPPED_OUT,
  popOutApiMocks,
  renderWindowRouter,
  StoreComposer,
  sessionDetail,
} from './session-pop-out-router.test-harness'

const apiMocks: { current: object } = vi.hoisted(() => ({ current: {} }))
vi.mock('@/shared/lib/ipc', async () => ({
  api: (await import('@/test-utils/preload-api')).preloadApi(
    new Proxy({}, { get: (_target, name) => Reflect.get(apiMocks.current, name) }),
  ),
}))

let mocks: ReturnType<typeof popOutApiMocks>

function MainWindowShell({ outlet }: { readonly outlet: React.ReactNode }) {
  useMainWindowSessionPopOut()
  return (
    <>
      <StoreComposer />
      {outlet}
    </>
  )
}

beforeEach(() => {
  mocks = popOutApiMocks()
  mocks.getSessionPopOutState.mockResolvedValue({ sessionId: POPPED_OUT })
  apiMocks.current = mocks
  useChatStore.getState().upsertSession(sessionDetail(POPPED_OUT))
  useChatStore.getState().upsertSession(sessionDetail(OTHER))
})

// One test per file: the window reads which Session is popped out once per page, and a file is
// one page here.
describe('the main window at start', () => {
  // A reload, or a main window opened again, may start on the popped-out Session's route.
  it('asks which Session is popped out before it loads a Session route', async () => {
    expect(useSessionPopOutStore.getState().known).toBe(false)

    const view = await renderWindowRouter({
      initialPath: `/sessions/${POPPED_OUT}`,
      beforeLoad: guardMainWindowNavigation,
      shell: (outlet) => <MainWindowShell outlet={outlet} />,
    })

    expect(mocks.getSessionPopOutState).toHaveBeenCalledOnce()
    expect(mocks.takeBackSessionPopOut).toHaveBeenCalledExactlyOnceWith({ sessionId: POPPED_OUT })
    expect(await view.findByLabelText(`Composer for ${POPPED_OUT}`)).toBeTruthy()
  })
})
