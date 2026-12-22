import { describe, expect, it } from 'vitest'
import { formatNoteId } from '../note'
import {
  COMB_PROVIDER_KEY,
  isNoteReference,
  noteProviderOf,
  qualifiedNoteId,
} from '../note-provider-ids'

const COMB_ID = formatNoteId(Date.UTC(2026, 11, 15), new Uint8Array(10).fill(3))

describe('note provider IDs (ADR 0097)', () => {
  it("reads a bare note ID as Comb's", () => {
    expect(noteProviderOf(COMB_ID)).toEqual({ providerKey: COMB_PROVIDER_KEY, rawId: COMB_ID })
  })

  it("reads an extension provider's qualified ID, the raw ID kept whole with its colons", () => {
    const id = qualifiedNoteId('ext:obsidian.vault/main', 'Journal/2026: plans.md')

    expect(id).toBe('ext:obsidian.vault/main:Journal/2026: plans.md')
    expect(noteProviderOf(id)).toEqual({
      providerKey: 'ext:obsidian.vault/main',
      rawId: 'Journal/2026: plans.md',
    })
    expect(isNoteReference(id)).toBe(true)
  })

  it('refuses anything else', () => {
    for (const id of ['n_1', '../x', 'ext:obsidian/main', 'ext:obsidian/main:', 'comb:n_1']) {
      expect(noteProviderOf(id)).toBeNull()
      expect(isNoteReference(id)).toBe(false)
    }
  })
})
