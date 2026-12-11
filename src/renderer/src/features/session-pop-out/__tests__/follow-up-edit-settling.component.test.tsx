import type { SessionFollowUpEdit } from '@/features/chat/hooks'
import { act } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { queuedMessageEditStashKey, useQueuedMessageEditStore } from '@/features/composer/state'
import { snapshotSessionDrafts } from '../lib/session-draft-handover'
import {
  composer,
  keyIn,
  mountComposer,
  resetDraftHandover,
  SESSION,
  startWindow,
} from './draft-handover.test-harness'

/*
 * An edit being saved or cancelled crossed with the drafts. The save finished in the giving window,
 * the other window's adoption failed, and the saved text came back as a draft.
 */
vi.mock('@/shared/lib/ipc', async () => ({
  api: (await import('@/test-utils/preload-api')).preloadApi(
    (await import('./draft-handover-ipc.test-harness')).ipc,
  ),
}))

const BASED: SessionFollowUpEdit = {
  followUpId: 'follow-up-1',
  holdId: 'hold-1',
  queueRevision: 3,
  leaseExpiresAt: 30_000,
  item: {
    id: 'follow-up-1',
    text: 'queued',
    attachmentCount: 0,
    createdAt: 1,
    deliveryState: 'pending',
    attachments: [],
    editable: true,
  },
}

function editIn(phase: 'editing' | 'saving' | 'cancelling') {
  startWindow('/repo')
  mountComposer()
  act(() => composer().setInput('the edited Follow-up'))
  composer().saveScopedDraft(queuedMessageEditStashKey(SESSION), {
    input: 'the draft it set aside',
    attachments: [],
  })
  useQueuedMessageEditStore.getState().setEdit(SESSION, {
    phase,
    followUpId: 'follow-up-1',
    contextKey: keyIn('/repo'),
    based: BASED,
  })
}

const SETTLING: readonly ('saving' | 'cancelling')[] = ['saving', 'cancelling']

beforeEach(() => {
  resetDraftHandover()
  useQueuedMessageEditStore.setState(useQueuedMessageEditStore.getInitialState(), true)
})

describe('the drafts that cross with a Follow-up edit', () => {
  it('carry an edit that is open, with the draft it set aside', () => {
    editIn('editing')

    const handover = snapshotSessionDrafts(SESSION)

    expect(handover.followUpEdit).toMatchObject({ followUpId: 'follow-up-1', holdId: 'hold-1' })
    expect(handover.drafts.map(({ position, input }) => ({ position, input }))).toEqual([
      { position: 'stash', input: 'the draft it set aside' },
      { position: 'node:node-1', input: 'the edited Follow-up' },
    ])
  })

  it.each(SETTLING)(
    'leave an edit that is %s here, and carry the draft it set aside in its place',
    (phase) => {
      editIn(phase)

      const handover = snapshotSessionDrafts(SESSION)

      expect(handover.followUpEdit).toBeUndefined()
      expect(handover.drafts.map(({ position, input }) => ({ position, input }))).toEqual([
        { position: 'node:node-1', input: 'the draft it set aside' },
      ])
    },
  )
})
