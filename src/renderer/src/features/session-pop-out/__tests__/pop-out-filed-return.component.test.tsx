import { fireEvent, screen, waitFor } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { receiveReturnedSessionDrafts } from '../lib/session-drafts'
import { renderMainWindowOnSession, returnedText } from './filed-return.test-harness'
import { POPPED_OUT, popOutApiMocks, resetWindowState } from './session-pop-out-router.test-harness'

/*
 * A Pop out while the main window has filed a return it could not yet name filed says which return
 * it filed, so the main process does not give that text to the pop-out as well.
 */
const apiMocks: { current: object } = vi.hoisted(() => ({ current: {} }))
vi.mock('@/shared/lib/ipc', async () => ({
  api: (await import('@/test-utils/preload-api')).preloadApi(
    new Proxy({}, { get: (_target, name) => Reflect.get(apiMocks.current, name) }),
  ),
}))

const RETURN_ID = 7

const RETURNED = returnedText('typed in the pop-out', RETURN_ID)

let mocks: ReturnType<typeof popOutApiMocks>

beforeEach(() => {
  mocks = popOutApiMocks()
  apiMocks.current = mocks
  resetWindowState(null)
})

describe('Pop out after a return this window filed but could not name filed', () => {
  it('names that return on the open request', async () => {
    mocks.takeReturnedSessionDrafts
      .mockResolvedValueOnce([RETURNED])
      // Naming it filed fails, here and when the window reads again as it starts.
      .mockRejectedValue(new Error('main process busy'))
    await receiveReturnedSessionDrafts()
    await renderMainWindowOnSession()
    await screen.findByLabelText(`Composer for ${POPPED_OUT}`)

    fireEvent.click(screen.getByRole('button', { name: 'Pop out' }))

    await waitFor(() => expect(mocks.openSessionPopOut).toHaveBeenCalledOnce())
    expect(mocks.openSessionPopOut).toHaveBeenCalledWith(
      expect.objectContaining({ sessionId: POPPED_OUT, filedReturnId: RETURN_ID }),
    )
  })
})
