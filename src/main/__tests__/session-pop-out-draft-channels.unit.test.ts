import { SessionId } from '@shared/types/brand'
import type { SessionDraftHandover } from '@shared/types/session-pop-out'
import { describe, expect, it, vi } from 'vitest'
import {
  createSessionPopOutDraftStore,
  sessionPopOutDraftChannels,
} from '../session-pop-out-drafts'

/*
 * A sync that reaches the draft channels after the pop-out closed, as one sent just before its
 * window went, is dropped. Through IPC the sender's role is checked first, so this calls the
 * channels themselves.
 */
const SESSION = SessionId('session-1')
const PAGE_ID = 7

const handover: SessionDraftHandover = {
  drafts: [
    { position: 'main', projectPath: null, input: 'late', attachments: [], wagglePreset: null },
  ],
  editedPending: false,
  previews: [],
}

function channels(popOut: { readonly contentsId: number; readonly sessionId: SessionId } | null) {
  const drafts = createSessionPopOutDraftStore()
  const keep = vi.spyOn(drafts, 'keep')
  const subject = sessionPopOutDraftChannels(
    drafts,
    () => (popOut === null ? null : { ...popOut, finalDraftsArrived: null }),
    { handOverParkedFollowUpEditHolds: vi.fn(), windowPageCheck: () => () => true },
  )
  return { subject, keep }
}

describe('the pop-out draft channels', () => {
  it('drop a sync that arrives once no pop-out is open', () => {
    const { subject, keep } = channels(null)

    expect(() =>
      subject.syncDrafts(PAGE_ID, { sessionId: SESSION, handover, final: false }),
    ).not.toThrow()
    expect(keep).not.toHaveBeenCalled()
  })

  it('keep a sync from the open pop-out', () => {
    const { subject, keep } = channels({ contentsId: PAGE_ID, sessionId: SESSION })

    subject.syncDrafts(PAGE_ID, { sessionId: SESSION, handover, final: false })

    expect(keep).toHaveBeenCalledExactlyOnceWith(SESSION, handover)
  })
})
