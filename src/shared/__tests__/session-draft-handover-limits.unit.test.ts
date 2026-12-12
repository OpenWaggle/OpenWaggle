import { describe, expect, it } from 'vitest'
import {
  previewsWithinLimit,
  SESSION_DRAFT_HANDOVER_LIMITS,
  sessionDraftHandoverOverLimit,
} from '../session-draft-handover-limits'

const preview = (id: string, size: number) => ({ id, bytes: new Uint8Array(size) })
const LIMIT = SESSION_DRAFT_HANDOVER_LIMITS.previewBytes

describe('a Session draft handover within its limits together', () => {
  it('keeps the previews, in order, that fit, and skips the ones that do not', () => {
    const kept = previewsWithinLimit([
      preview('first', LIMIT / 2),
      preview('too big now', LIMIT / 2 + 1),
      preview('fits', LIMIT / 2),
      preview('nothing left', 1),
    ])

    expect(kept.map((each) => each.id)).toEqual(['first', 'fits'])
  })

  it('counts text in UTF-8 bytes', () => {
    const half = SESSION_DRAFT_HANDOVER_LIMITS.textBytes / 2
    const ascii = { input: 'x'.repeat(half), attachments: [] }
    // Two bytes each in UTF-8: the same length in characters is twice the bytes.
    const accented = { input: 'é'.repeat(half / 2 + 1), attachments: [] }

    expect(sessionDraftHandoverOverLimit({ drafts: [ascii, ascii], previews: [] })).toBeNull()
    expect(sessionDraftHandoverOverLimit({ drafts: [ascii, accented], previews: [] })).toMatch(
      'UTF-8 bytes',
    )
  })
})
