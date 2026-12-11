import { RETURNED_DRAFTS_PAST_BOUNDS_ERROR_NAME } from '@shared/domain/session-pop-out-refusals'
import { SESSION_INPUT_LIMITS } from '@shared/session-input-limits'
import type { SessionId } from '@shared/types/brand'
import type { SessionDraftHandover } from '@shared/types/session-pop-out'
import { act, fireEvent, screen, waitFor } from '@testing-library/react'
import type { ReactNode } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { useChatStore } from '@/features/chat/state'
import { useComposerStore } from '@/features/composer/state'
import { useUIStore } from '@/shell/ui-store'
import { electronInvokeError } from '@/test-utils/electron-invoke-error'
import { PopOutSessionButton } from '../components/PopOutSessionButton'
import { useMainWindowSessionPopOut } from '../hooks/useSessionPopOutGuards'
import { guardMainWindowNavigation } from '../lib/main-window-guards'
import { keyOf } from '../lib/session-draft-places'
import { useSessionPopOutStore } from '../state/session-pop-out-store'
import {
  OTHER,
  POPPED_OUT,
  popOutApiMocks,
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

const TOO_LARGE =
  "This session's drafts are too large to move together. Send or shorten a draft, then pop out again."

/** A Session the button pops out instead of the shown one, as the row's hover icon will. */
let buttonSession: SessionId | null = null

/** The main window's header button for the store's Session, beside what the window shows. */
function MainWindowShell({ outlet }: { readonly outlet: ReactNode }) {
  useMainWindowSessionPopOut()
  const active = useChatStore((state) => state.activeSessionId)
  return (
    <>
      <PopOutSessionButton sessionId={buttonSession ?? active} />
      <StoreComposer />
      {outlet}
    </>
  )
}

async function renderMainWindow(initialPath: string) {
  return renderWindowRouter({
    initialPath,
    beforeLoad: guardMainWindowNavigation,
    shell: (outlet) => <MainWindowShell outlet={outlet} />,
  })
}

afterEach(() => {
  vi.restoreAllMocks()
})

beforeEach(() => {
  buttonSession = null
  mocks = popOutApiMocks()
  apiMocks.current = mocks
  resetWindowState(null)
})

describe('Pop out from the main window', () => {
  // Decision 19: the main window that showed the Session goes home, and does not bounce back.
  it('pops out the shown Session at its branch and node, then shows the home screen', async () => {
    const view = await renderMainWindow(`/sessions/${POPPED_OUT}?branch=b&node=n`)
    await screen.findByLabelText(`Composer for ${POPPED_OUT}`)

    fireEvent.click(screen.getByRole('button', { name: 'Pop out' }))

    await waitFor(() => expect(view.router.state.location.pathname).toBe('/'))
    expect(mocks.openSessionPopOut).toHaveBeenCalledExactlyOnceWith({
      sessionId: POPPED_OUT,
      branchId: 'b',
      nodeId: 'n',
    })
    expect(screen.getByText('Home')).toBeTruthy()
    expect(screen.queryByLabelText(`Composer for ${POPPED_OUT}`)).toBeNull()
    // The chat route's effects select the routed Session again as it leaves; it is refused.
    act(() => useChatStore.getState().setActiveSession(POPPED_OUT))
    expect(useChatStore.getState().activeSessionId).toBeNull()
  })

  it('pops out a Session the window is not showing and stays where it is', async () => {
    mocks.openSessionPopOut.mockResolvedValueOnce({ sessionId: OTHER })
    buttonSession = OTHER
    const view = await renderMainWindow(`/sessions/${POPPED_OUT}`)
    await screen.findByLabelText(`Composer for ${POPPED_OUT}`)

    fireEvent.click(screen.getByRole('button', { name: 'Pop out' }))

    await waitFor(() =>
      expect(mocks.openSessionPopOut).toHaveBeenCalledExactlyOnceWith({ sessionId: OTHER }),
    )
    await waitFor(() => expect(useSessionPopOutStore.getState().poppedOutSessionId).toBe(OTHER))
    expect(view.router.state.location.pathname).toBe(`/sessions/${POPPED_OUT}`)
    expect(screen.getByLabelText(`Composer for ${POPPED_OUT}`)).toBeTruthy()
  })

  // Its pop-out owns its drafts; this window gives none up for it.
  it('only brings the pop-out forward for a Session already popped out, and keeps its drafts', async () => {
    const draftKey = `project:/p:session:${OTHER}:main`
    useComposerStore.getState().saveScopedDraft(draftKey, { input: 'kept', attachments: [] })
    act(() => useSessionPopOutStore.setState({ poppedOutSessionId: OTHER, known: true }))
    mocks.openSessionPopOut.mockResolvedValueOnce({ sessionId: OTHER })
    buttonSession = OTHER
    await renderMainWindow(`/sessions/${POPPED_OUT}`)
    await screen.findByLabelText(`Composer for ${POPPED_OUT}`)

    fireEvent.click(screen.getByRole('button', { name: 'Pop out' }))

    await waitFor(() =>
      expect(mocks.openSessionPopOut).toHaveBeenCalledExactlyOnceWith({ sessionId: OTHER }),
    )
    expect(useComposerStore.getState().scopedDrafts[draftKey]?.input).toBe('kept')
  })

  // Where the window is is read again once the pop-out opened.
  it('stays on another Session the reader opened while the pop-out opened', async () => {
    let opened: (state: { sessionId: SessionId }) => void = () => {}
    mocks.openSessionPopOut.mockImplementationOnce(
      () => new Promise((resolve) => (opened = resolve)),
    )
    const view = await renderMainWindow(`/sessions/${POPPED_OUT}`)
    await screen.findByLabelText(`Composer for ${POPPED_OUT}`)

    fireEvent.click(screen.getByRole('button', { name: 'Pop out' }))
    await waitFor(() => expect(mocks.openSessionPopOut).toHaveBeenCalledOnce())
    await act(() =>
      view.router.navigate({ to: '/sessions/$sessionId', params: { sessionId: OTHER } }),
    )
    act(() => useChatStore.getState().setActiveSession(OTHER))
    await act(async () => opened({ sessionId: POPPED_OUT }))

    await waitFor(() =>
      expect(useSessionPopOutStore.getState().poppedOutSessionId).toBe(POPPED_OUT),
    )
    expect(view.router.state.location.pathname).toBe(`/sessions/${OTHER}`)
    expect(useChatStore.getState().activeSessionId).toBe(OTHER)
  })

  it.each([
    ['opens no window', new Error('no window')],
    [
      'is refused for another reason',
      electronInvokeError(
        'session-pop-out:open',
        'Already popped out.',
        'SessionAlreadyPoppedOutError',
      ),
    ],
  ])('says so when the Session %s, and stays', async (_why, failure) => {
    mocks.openSessionPopOut.mockRejectedValueOnce(failure)
    const view = await renderMainWindow(`/sessions/${POPPED_OUT}`)
    await screen.findByLabelText(`Composer for ${POPPED_OUT}`)
    await waitFor(() => expect(mocks.takeReturnedSessionDrafts).toHaveBeenCalledOnce())

    fireEvent.click(screen.getByRole('button', { name: 'Pop out' }))

    await waitFor(() =>
      expect(useUIStore.getState().toastData?.message).toBe('Could not pop out this session.'),
    )
    await act(() => new Promise((resolve) => setTimeout(resolve, 0)))
    expect(mocks.takeReturnedSessionDrafts).toHaveBeenCalledOnce()
    expect(view.router.state.location.pathname).toBe(`/sessions/${POPPED_OUT}`)
  })

  // The drafts it gives up, joined with ones the last pop-out gave back that it has not filed (a
  // take that failed), are too large to move. Filed, they are this window's, to send or shorten.
  it('says why a Pop out is refused for drafts too large to move, and files the returned ones', async () => {
    const draftKey = keyOf(POPPED_OUT, { position: 'main', projectPath: null })
    useComposerStore.getState().saveScopedDraft(draftKey, { input: 'typed here', attachments: [] })
    mocks.openSessionPopOut.mockRejectedValueOnce(
      electronInvokeError(
        'session-pop-out:open',
        'Too large.',
        RETURNED_DRAFTS_PAST_BOUNDS_ERROR_NAME,
      ),
    )
    const view = await renderMainWindow(`/sessions/${POPPED_OUT}`)
    await screen.findByLabelText(`Composer for ${POPPED_OUT}`)
    await waitFor(() => expect(mocks.takeReturnedSessionDrafts).toHaveBeenCalledOnce())
    const returned: SessionDraftHandover = {
      drafts: [
        {
          position: 'main',
          projectPath: null,
          input: 'came back',
          attachments: [],
          wagglePreset: null,
        },
      ],
      editedPending: false,
      previews: [],
    }
    mocks.takeReturnedSessionDrafts.mockResolvedValue([
      { sessionId: POPPED_OUT, returnId: 7, handover: returned },
    ])

    fireEvent.click(screen.getByRole('button', { name: 'Pop out' }))

    await waitFor(() => expect(useUIStore.getState().toastData?.message).toBe(TOO_LARGE))
    await waitFor(() =>
      expect(mocks.takeReturnedSessionDrafts).toHaveBeenLastCalledWith({
        filed: [{ sessionId: POPPED_OUT, returnId: 7 }],
      }),
    )
    expect(useComposerStore.getState().scopedDrafts[draftKey]?.input).toBe(
      'typed here\n\ncame back',
    )
    expect(view.router.state.location.pathname).toBe(`/sessions/${POPPED_OUT}`)
  })

  // Past a handover's bounds on their own, the request's schema would refuse them unread, with no
  // reason to show. Nothing waits to be filed for them.
  it('says why without asking when its own drafts are too large to move, and keeps them', async () => {
    const draftKey = keyOf(POPPED_OUT, { position: 'main', projectPath: null })
    const input = 'x'.repeat(SESSION_INPUT_LIMITS.persistedTextBytes + 1)
    useComposerStore.getState().saveScopedDraft(draftKey, { input, attachments: [] })
    const view = await renderMainWindow(`/sessions/${POPPED_OUT}`)
    await screen.findByLabelText(`Composer for ${POPPED_OUT}`)
    await waitFor(() => expect(mocks.takeReturnedSessionDrafts).toHaveBeenCalledOnce())
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined)

    fireEvent.click(screen.getByRole('button', { name: 'Pop out' }))

    await waitFor(() => expect(useUIStore.getState().toastData?.message).toBe(TOO_LARGE))
    await act(() => new Promise((resolve) => setTimeout(resolve, 0)))
    // Its log says what happened, as the join's refusal's does.
    expect(warn).toHaveBeenCalledWith(
      expect.stringContaining(
        'DraftsPastHandoverBoundsError: The drafts this window gives up are too large to move on their own.',
      ),
    )
    expect(mocks.openSessionPopOut).not.toHaveBeenCalled()
    expect(mocks.takeReturnedSessionDrafts).toHaveBeenCalledOnce()
    expect(useComposerStore.getState().scopedDrafts[draftKey]?.input).toBe(input)
    expect(view.router.state.location.pathname).toBe(`/sessions/${POPPED_OUT}`)
  })

  // Decision 21: a new session draft has no Session to pop out.
  it('offers no Pop out without a Session', async () => {
    await renderMainWindow('/')

    expect(screen.getByRole('button', { name: 'Pop out' }).hasAttribute('disabled')).toBe(true)
  })
})
