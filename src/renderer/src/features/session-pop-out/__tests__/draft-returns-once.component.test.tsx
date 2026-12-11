import type { ReturnedSessionDrafts } from '@shared/types/session-pop-out'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { useComposerStore, useQueuedMessageEditStore } from '@/features/composer/state'
import { fileReturnedSessionDrafts } from '../lib/returned-drafts-filing'
import { keyIn, resetDraftHandover, SESSION, startWindow } from './draft-handover.test-harness'

/*
 * A return's text is filed once, by its id. A filing that fails after the text, and is tried again,
 * does not join it twice; and text that only looks the same as what the user typed is still joined.
 */
vi.mock('@/shared/lib/ipc', async () => ({
  api: (await import('@/test-utils/preload-api')).preloadApi(
    (await import('./draft-handover-ipc.test-harness')).ipc,
  ),
}))

function returned(
  input: string,
  returnId: number,
  extra: Partial<ReturnedSessionDrafts['handover']> = {},
) {
  const value: ReturnedSessionDrafts = {
    sessionId: SESSION,
    returnId,
    handover: {
      drafts: [
        {
          position: 'node:node-1',
          projectPath: '/repo',
          input,
          attachments: [],
          wagglePreset: null,
        },
      ],
      editedPending: false,
      previews: [],
      ...extra,
    },
  }
  return value
}

const heldText = () => useComposerStore.getState().scopedDrafts[keyIn('/repo')]?.input

beforeEach(() => {
  resetDraftHandover()
  startWindow('/repo')
})

afterEach(() => {
  vi.restoreAllMocks()
})

describe('filing what a pop-out gave back', () => {
  it('joins its text once when the filing failed after it and is tried again', async () => {
    const withEdit = returned('returned', 41, {
      followUpEdit: {
        followUpId: 'follow-up-1',
        holdId: 'hold-1',
        position: 'node:node-1',
        hostReferencedAttachmentIds: [],
      },
    })
    const edits = useQueuedMessageEditStore.getState()
    vi.spyOn(edits, 'setEdit').mockImplementationOnce(() => {
      throw new Error('edit store busy')
    })

    // Failed past its text, which a Pop out of the Session then says is here.
    await expect(fileReturnedSessionDrafts([withEdit])).resolves.toEqual({
      filed: [],
      unfiled: [withEdit],
      textFiled: [withEdit],
    })
    await expect(fileReturnedSessionDrafts([withEdit])).resolves.toEqual({
      filed: [withEdit],
      unfiled: [],
      textFiled: [],
    })

    expect(heldText()).toBe('returned')
    expect(useQueuedMessageEditStore.getState().edits).toMatchObject({
      [SESSION]: { followUpId: 'follow-up-1', adoptHoldId: 'hold-1' },
    })
  })

  it('joins a returned paragraph that the draft already ends with', async () => {
    await fileReturnedSessionDrafts([returned('Fix A.\n\nRun the tests.', 42)])

    await fileReturnedSessionDrafts([returned('Run the tests.', 43)])

    expect(heldText()).toBe('Fix A.\n\nRun the tests.\n\nRun the tests.')
  })
})
