import { describe, expect, it } from 'vitest'
import { memoryOpeningText } from '../always-loaded-limit'
import { type Note, NoteId } from '../note'

function note(id: string, text: string) {
  const saved: Note = {
    id: NoteId(id),
    environmentId: 'env-1',
    text,
    load: 'always',
    createdAt: 1,
    updatedAt: 1,
    generatedBy: 'agent',
  }
  return saved
}

describe("a Session's opening Personal notes", () => {
  it('lists each always-loaded note with its ID, as reference that ranks below the user', () => {
    const text = memoryOpeningText([
      note('n_0000000001aaaaaaaaaaaaaaaa', 'Answers in Spanish.'),
      note('n_0000000002aaaaaaaaaaaaaaaa', 'The tax spreadsheet lives in Documents/2026.'),
    ])
    expect(text).toContain('- [n_0000000001aaaaaaaaaaaaaaaa] Answers in Spanish.')
    expect(text).toContain('- [n_0000000002aaaaaaaaaaaaaaaa] The tax spreadsheet lives in')
    expect(text).toMatch(/reference/i)
    expect(text).toMatch(/what the user says in this conversation comes first/i)
    expect(text.indexOf('Answers in Spanish')).toBeLessThan(text.indexOf('tax spreadsheet'))
  })

  it('is empty when there are no notes, so the opening carries nothing', () => {
    expect(memoryOpeningText([])).toBe('')
  })
})
