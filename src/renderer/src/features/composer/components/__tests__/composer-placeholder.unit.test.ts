import { describe, expect, it } from 'vitest'
import { defaultComposerPlaceholder } from '../ComposerEditorArea'

describe('The composer hint', () => {
  it('offers Waggle and @ files in a project', () => {
    expect(defaultComposerPlaceholder(false, { waggle: true, files: true })).toBe(
      'Ask anything · / skills & Waggle · @ files',
    )
  })

  it('offers @ files in a Chat, whose folder the file search reads (ADR 0075)', () => {
    expect(defaultComposerPlaceholder(false, { waggle: false, files: true })).toBe(
      'Ask anything · / skills · @ files',
    )
  })

  it('offers skills only in a new Chat, which has no folder yet', () => {
    expect(defaultComposerPlaceholder(true, { waggle: false, files: false })).toBe(
      'Add a message · / skills',
    )
  })
})
