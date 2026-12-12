import { SessionId, SessionNodeId } from '@shared/types/brand'
import type { SessionPopOutReturnRequest } from '@shared/types/session-pop-out'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { useSessionStore } from '@/features/sessions/state'
import { returnPoppedOutSession } from '../lib/pop-out-guards'

/*
 * Return to app from the pop-out: a draft branch goes with the Session, and a second click while
 * the first is on its way is the same Return.
 */
const mocks = vi.hoisted(() => ({
  returnSessionPopOut: vi.fn<(request: SessionPopOutReturnRequest) => Promise<void>>(),
}))

vi.mock('@/shared/lib/ipc', async () => ({
  api: (await import('@/test-utils/preload-api')).preloadApi({
    returnSessionPopOut: mocks.returnSessionPopOut,
  }),
}))

const SESSION = SessionId('popped')

beforeEach(() => {
  mocks.returnSessionPopOut.mockReset().mockResolvedValue(undefined)
  useSessionStore.setState(useSessionStore.getInitialState(), true)
})

describe('Return to app', () => {
  it('takes the draft branch the pop-out is on to the main window', async () => {
    useSessionStore
      .getState()
      .setDraftBranch({ sessionId: SESSION, sourceNodeId: SessionNodeId('node-7') })

    await returnPoppedOutSession(SESSION, '?branch=b')

    expect(mocks.returnSessionPopOut).toHaveBeenCalledExactlyOnceWith({
      sessionId: SESSION,
      search: '?branch=b',
      draftBranchSourceNodeId: 'node-7',
    })
  })

  it('names no draft branch of another Session', async () => {
    useSessionStore
      .getState()
      .setDraftBranch({ sessionId: SessionId('other'), sourceNodeId: SessionNodeId('node-7') })

    await returnPoppedOutSession(SESSION, '')

    expect(mocks.returnSessionPopOut).toHaveBeenCalledExactlyOnceWith({
      sessionId: SESSION,
      search: '',
    })
  })

  it('sends one Return for clicks made while the first is on its way', async () => {
    let answer: () => void = () => undefined
    mocks.returnSessionPopOut.mockImplementationOnce(
      () =>
        new Promise<void>((resolve) => {
          answer = resolve
        }),
    )

    const first = returnPoppedOutSession(SESSION, '?panel=diff', { kind: 'panel' })
    const second = returnPoppedOutSession(SESSION, '?panel=diff', { kind: 'panel' })
    answer()
    await Promise.all([first, second])
    expect(mocks.returnSessionPopOut).toHaveBeenCalledOnce()

    // Once answered, a later click is a new Return.
    await returnPoppedOutSession(SESSION, '')
    expect(mocks.returnSessionPopOut).toHaveBeenCalledTimes(2)
  })
})
