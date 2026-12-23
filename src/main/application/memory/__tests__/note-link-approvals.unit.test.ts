import { describe, expect, it } from 'vitest'
import {
  createNoteLinkApprovals,
  MAX_PENDING_APPROVALS,
  NOTE_LINK_APPROVAL_TTL_MS,
} from '../note-link-approvals'

const SUBJECT = {
  noteId: 'ext:notebook/handbook:team',
  allowKey: 'global:notebook',
  scheme: 'obsidian',
}

describe('the one-time tokens of note link questions', () => {
  it('redeems a token once, for exactly the question it was minted for', () => {
    const approvals = createNoteLinkApprovals()
    const token = approvals.mint(SUBJECT, 0)

    expect(approvals.redeem(token, SUBJECT, 1)).toBe(true)
    expect(approvals.redeem(token, SUBJECT, 2)).toBe(false)
  })

  it.each([
    ['another note', { ...SUBJECT, noteId: 'ext:notebook/handbook:other' }],
    ['another extension', { ...SUBJECT, allowKey: 'global:other' }],
    ['the same extension in another scope', { ...SUBJECT, allowKey: 'project:/work:notebook' }],
    ['another scheme', { ...SUBJECT, scheme: 'zotero' }],
  ])('refuses and spends a token used for %s', (_what, subject) => {
    const approvals = createNoteLinkApprovals()
    const token = approvals.mint(SUBJECT, 0)

    expect(approvals.redeem(token, subject, 1)).toBe(false)
    expect(approvals.redeem(token, SUBJECT, 2)).toBe(false)
  })

  it('refuses a token past its time', () => {
    const approvals = createNoteLinkApprovals()
    const token = approvals.mint(SUBJECT, 0)

    expect(approvals.redeem(token, SUBJECT, NOTE_LINK_APPROVAL_TTL_MS)).toBe(false)
  })

  it('mints a different token for each question', () => {
    const approvals = createNoteLinkApprovals()

    expect(approvals.mint(SUBJECT, 0)).not.toBe(approvals.mint(SUBJECT, 0))
  })

  // Review round 2, P3-2.
  it(`drops the oldest open question past ${MAX_PENDING_APPROVALS}`, () => {
    const approvals = createNoteLinkApprovals()
    const tokens = Array.from({ length: MAX_PENDING_APPROVALS + 1 }, (_, index) =>
      approvals.mint({ ...SUBJECT, noteId: `note-${index}` }, index),
    )

    expect(approvals.openCount()).toBe(MAX_PENDING_APPROVALS)
    expect(approvals.redeem(tokens[0] ?? '', { ...SUBJECT, noteId: 'note-0' }, 100)).toBe(false)
    expect(approvals.redeem(tokens[1] ?? '', { ...SUBJECT, noteId: 'note-1' }, 100)).toBe(true)
    const last = MAX_PENDING_APPROVALS
    expect(approvals.redeem(tokens[last] ?? '', { ...SUBJECT, noteId: `note-${last}` }, 100)).toBe(
      true,
    )
  })

  it('drops the expired questions when it mints a new one', () => {
    const approvals = createNoteLinkApprovals()
    approvals.mint(SUBJECT, 0)
    approvals.mint(SUBJECT, 1)
    const live = approvals.mint(SUBJECT, NOTE_LINK_APPROVAL_TTL_MS - 1)

    expect(approvals.openCount()).toBe(3)
    approvals.mint(SUBJECT, NOTE_LINK_APPROVAL_TTL_MS + 1)

    expect(approvals.openCount()).toBe(2)
    expect(approvals.redeem(live, SUBJECT, NOTE_LINK_APPROVAL_TTL_MS + 2)).toBe(true)
  })
})
