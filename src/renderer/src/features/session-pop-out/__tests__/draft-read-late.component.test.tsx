import { act } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { useUIStore } from '@/shell/ui-store'
import { POP_OUT_DRAFT_READ_RETRY_DELAYS_MS, startPopOutDrafts } from '../lib/pop-out-drafts-start'
import { POP_OUT_DRAFT_SYNC_DELAY_MS } from '../lib/pop-out-draft-sync'
import { ipc } from './draft-handover-ipc.test-harness'
import {
  composer,
  mountComposer,
  resetDraftHandover,
  SESSION,
  startWindow,
} from './draft-handover.test-harness'

/*
 * After a late read that found no drafts, what was typed meanwhile counted as sent, so a reload
 * lost it; and while reads failed, the user was not told the draft was not saved. A file of its
 * own: the page's one start stays.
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

describe('a pop-out whose first read of its drafts failed', () => {
  it('tells the user typing is not saved yet, then sends what was typed once a read works', async () => {
    startWindow('/repo')
    mountComposer()
    ipc.readSessionPopOutDrafts
      .mockRejectedValueOnce(new Error('main process busy'))
      .mockResolvedValueOnce(null)
    ipc.syncSessionPopOutDrafts.mockClear()

    await startPopOutDrafts(SESSION)
    act(() => composer().setInput('typed meanwhile'))
    expect(useUIStore.getState().toastMessage).toContain('could not be saved outside this window')
    useUIStore.setState({ toastMessage: null, toastData: null })
    act(() => composer().setInput('typed meanwhile, more'))
    expect(useUIStore.getState().toastMessage).toBeNull()

    await vi.advanceTimersByTimeAsync(POP_OUT_DRAFT_READ_RETRY_DELAYS_MS[0])
    await vi.advanceTimersByTimeAsync(POP_OUT_DRAFT_SYNC_DELAY_MS)

    // Sent with no further change: a reload now reads it back.
    expect(ipc.syncSessionPopOutDrafts).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({
        final: false,
        handover: expect.objectContaining({
          drafts: [expect.objectContaining({ input: 'typed meanwhile, more' })],
        }),
      }),
    )
    act(() => composer().setInput('after the read'))
    expect(useUIStore.getState().toastMessage).toBeNull()
  })
})
