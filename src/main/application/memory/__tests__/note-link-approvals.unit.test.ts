import { describe, expect, it } from 'vitest'
import { createNoteLinkApprovals, NOTE_LINK_APPROVAL_TTL_MS } from '../note-link-approvals'

const SUBJECT = {
  noteId: 'ext:notebook/handbook:team',
  extensionId: 'notebook',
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
    ['another extension', { ...SUBJECT, extensionId: 'other' }],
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
})
