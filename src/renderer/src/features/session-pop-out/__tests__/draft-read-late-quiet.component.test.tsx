import { act } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { useUIStore } from '@/shell/ui-store'
import { POP_OUT_DRAFT_READ_RETRY_DELAYS_MS, startPopOutDrafts } from '../lib/pop-out-drafts-start'
import { ipc } from './draft-handover-ipc.test-harness'
import {
  composer,
  mountComposer,
  resetDraftHandover,
  SESSION,
  startWindow,
} from './draft-handover.test-harness'

/*
 * The notice that typing is not saved stops once a read works. A file of its own: the page's one
 * start stays.
 */
vi.mock('@/shared/lib/ipc', async () => ({
  api: (await import('@/test-utils/preload-api')).preloadApi(
    (await import('./draft-handover-ipc.test-harness')).ipc,
  ),
}))

beforeEach(() => {
  resetDraftHandover()
  vi.useFakeTimers()
  useUIStore.setState({ toastMessage: null, toastData: null })
})

afterEach(() => {
  vi.useRealTimers()
})

describe('a pop-out whose first read of its drafts failed, then worked', () => {
  it('does not tell the user anything when they type only after the read', async () => {
    startWindow('/repo')
    mountComposer()
    ipc.readSessionPopOutDrafts
      .mockRejectedValueOnce(new Error('main process busy'))
      .mockResolvedValueOnce(null)

    await startPopOutDrafts(SESSION)
    await vi.advanceTimersByTimeAsync(POP_OUT_DRAFT_READ_RETRY_DELAYS_MS[0])
    act(() => composer().setInput('typed after the read'))

    expect(useUIStore.getState().toastMessage).toBeNull()
  })
})
