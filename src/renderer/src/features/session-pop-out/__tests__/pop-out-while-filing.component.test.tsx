import type { ReturnedSessionDrafts } from '@shared/types/session-pop-out'
import { act, fireEvent, screen, waitFor } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { popOutWithDrafts, receiveReturnedSessionDrafts } from '../lib/session-drafts'
import { renderMainWindowOnSession, returnedText } from './filed-return.test-harness'
import { POPPED_OUT, popOutApiMocks, resetWindowState } from './session-pop-out-router.test-harness'

/*
 * A Pop out while the main window still files what a pop-out gave back waits for that filing, so
 * the pop-out opens with the text and the main window keeps no copy.
 */
const apiMocks: { current: object } = vi.hoisted(() => ({ current: {} }))
vi.mock('@/shared/lib/ipc', async () => ({
  api: (await import('@/test-utils/preload-api')).preloadApi(
    new Proxy({}, { get: (_target, name) => Reflect.get(apiMocks.current, name) }),
  ),
}))

let mocks: ReturnType<typeof popOutApiMocks>

beforeEach(() => {
  mocks = popOutApiMocks()
  apiMocks.current = mocks
  resetWindowState(null)
})

describe('Pop out while the main window files a return', () => {
  it('waits for the filing, then gives the returned text to the pop-out', async () => {
    let answerTake: (returned: readonly ReturnedSessionDrafts[]) => void = () => undefined
    mocks.takeReturnedSessionDrafts.mockImplementationOnce(
      () => new Promise((resolve) => (answerTake = resolve)),
    )
    const receiving = receiveReturnedSessionDrafts()
    await renderMainWindowOnSession()
    await screen.findByLabelText(`Composer for ${POPPED_OUT}`)

    fireEvent.click(screen.getByRole('button', { name: 'Pop out' }))
    await act(async () => {
      answerTake([returnedText('typed in the pop-out', 3)])
      await receiving
    })

    await waitFor(() => expect(mocks.openSessionPopOut).toHaveBeenCalledOnce())
    expect(mocks.openSessionPopOut).toHaveBeenCalledWith(
      expect.objectContaining({
        sessionId: POPPED_OUT,
        drafts: expect.objectContaining({
          drafts: [expect.objectContaining({ input: 'typed in the pop-out' })],
        }),
      }),
    )
  })

  // The wait was a `Promise.all`, which an earlier failed Pop out cut short.
  it('still waits for the filing when an earlier Pop out fails meanwhile', async () => {
    await renderMainWindowOnSession()
    await screen.findByLabelText(`Composer for ${POPPED_OUT}`)
    let failFirst: (error: Error) => void = () => undefined
    const firstOpen = vi.fn(() => new Promise<never>((_resolve, reject) => (failFirst = reject)))
    const first = popOutWithDrafts(POPPED_OUT, firstOpen)
    await waitFor(() => expect(firstOpen).toHaveBeenCalledOnce())
    let answerTake: (returned: readonly ReturnedSessionDrafts[]) => void = () => undefined
    mocks.takeReturnedSessionDrafts.mockImplementationOnce(
      () => new Promise((resolve) => (answerTake = resolve)),
    )
    const receiving = receiveReturnedSessionDrafts()
    const open = vi.fn(() => Promise.resolve(true))
    const second = popOutWithDrafts(POPPED_OUT, open)

    await act(async () => {
      failFirst(new Error('The pop-out did not open'))
      await first.catch(() => undefined)
    })
    expect(open).not.toHaveBeenCalled()

    await act(async () => {
      answerTake([returnedText('typed in the pop-out', 4)])
      await receiving
      await second
    })
    expect(open).toHaveBeenCalledWith(
      expect.objectContaining({
        drafts: [expect.objectContaining({ input: 'typed in the pop-out' })],
      }),
    )
  })
})
