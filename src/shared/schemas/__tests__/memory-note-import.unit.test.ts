import { describe, expect, it } from 'vitest'
import { safeDecodeUnknown } from '../../schema'
import {
  memoryImportPreviewRequestSchema,
  memoryNotesImportRequestSchema,
} from '../memory-note-import'
import { memoryNotesCopyRequestSchema } from '../memory-notes-page'

function accepts(schema: Parameters<typeof safeDecodeUnknown>[0], value: unknown) {
  return safeDecodeUnknown(schema, value).success
}

describe('memoryImportPreviewRequestSchema', () => {
  it('takes a found file by path or a chosen file with its text, and nothing else', () => {
    expect(accepts(memoryImportPreviewRequestSchema, { kind: 'found', path: '/a/MEMORY.md' })).toBe(
      true,
    )
    expect(
      accepts(memoryImportPreviewRequestSchema, { kind: 'chosen', name: 'notes.md', text: '' }),
    ).toBe(true)
    expect(accepts(memoryImportPreviewRequestSchema, { kind: 'found', path: '' })).toBe(false)
    expect(
      accepts(memoryImportPreviewRequestSchema, {
        kind: 'chosen',
        name: 'big.md',
        text: 'x'.repeat(1024 * 1024 + 1),
      }),
    ).toBe(false)
  })
})

describe('memoryNotesImportRequestSchema', () => {
  it('takes at least one note and an origin', () => {
    expect(
      accepts(memoryNotesImportRequestSchema, {
        origin: 'Hermes USER.md',
        notes: [{ text: 'Prefers tea', details: 'Green.' }],
      }),
    ).toBe(true)
    expect(accepts(memoryNotesImportRequestSchema, { origin: 'notes.md', notes: [] })).toBe(false)
    expect(
      accepts(memoryNotesImportRequestSchema, { origin: '', notes: [{ text: 'Prefers tea' }] }),
    ).toBe(false)
  })
})

describe('memoryNotesCopyRequestSchema', () => {
  it('takes two provider keys of at most 256 characters', () => {
    expect(accepts(memoryNotesCopyRequestSchema, { from: 'comb', to: 'ext:obsidian/vault' })).toBe(
      true,
    )
    expect(accepts(memoryNotesCopyRequestSchema, { from: '', to: 'comb' })).toBe(false)
    expect(accepts(memoryNotesCopyRequestSchema, { from: 'comb', to: 'x'.repeat(257) })).toBe(false)
  })
})
