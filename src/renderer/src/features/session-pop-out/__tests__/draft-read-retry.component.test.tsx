import type { SessionDraftHandover } from '@shared/types/session-pop-out'
import { act } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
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
 * A read of the drafts that failed was taken as "no drafts", and the first sync replaced the ones
 * the main process held. A file of its own: the page's one start stays.
 */
vi.mock('@/shared/lib/ipc', async () => ({
  api: (await import('@/test-utils/preload-api')).preloadApi(
    (await import('./draft-handover-ipc.test-harness')).ipc,
  ),
}))

function saved(input: string) {
  const handover: SessionDraftHandover = {
    drafts: [
      { position: 'node:node-1', projectPath: '/repo', input, attachments: [], wagglePreset: null },
    ],
    editedPending: false,
    previews: [],
  }
  return handover
}

beforeEach(() => {
  resetDraftHandover()
  vi.useFakeTimers()
})

afterEach(() => {
  vi.useRealTimers()
})

describe('a pop-out that could not read its drafts', () => {
  it('sends nothing until a read works, then keeps what it read and what was typed', async () => {
    startWindow('/repo')
    mountComposer()
    ipc.readSessionPopOutDrafts
      .mockRejectedValueOnce(new Error('main process busy'))
      .mockResolvedValueOnce(saved('kept by the main process'))
    ipc.syncSessionPopOutDrafts.mockClear()

    await startPopOutDrafts(SESSION)
    act(() => composer().setInput('typed meanwhile'))
    await vi.advanceTimersByTimeAsync(POP_OUT_DRAFT_SYNC_DELAY_MS)
    // Not taken as "no drafts": no sync replaces the main process's copy, no close is answered.
    expect(ipc.syncSessionPopOutDrafts).not.toHaveBeenCalled()
    expect(ipc.requested.listener).toBeNull()

    await vi.advanceTimersByTimeAsync(POP_OUT_DRAFT_READ_RETRY_DELAYS_MS[0])
    expect(composer().input).toBe('typed meanwhile\n\nkept by the main process')
    act(() => composer().setInput(`${composer().input}!`))
    await vi.advanceTimersByTimeAsync(POP_OUT_DRAFT_SYNC_DELAY_MS)
    expect(ipc.syncSessionPopOutDrafts).toHaveBeenLastCalledWith(
      expect.objectContaining({
        handover: expect.objectContaining({
          drafts: [
            expect.objectContaining({ input: 'typed meanwhile\n\nkept by the main process!' }),
          ],
        }),
      }),
    )
  })
})
