import { describe, expect, it } from 'vitest'
import { memoryOpeningText } from '../always-loaded-limit'
import { type Note, NoteId } from '../note'

const VAULT = 'ext:obsidian/vault'

function note(id: string, text: string, overrides: Partial<Note> = {}) {
  const saved: Note = {
    id: NoteId(id),
    environmentId: 'env-1',
    text,
    load: 'always',
    createdAt: 1,
    updatedAt: 1,
    generatedBy: 'agent',
    ...overrides,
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

  it("loads a page the person wrote with its text quoted, and other notes' details not at all", () => {
    const text = memoryOpeningText([
      note(`${VAULT}:Rules.md`, 'Rules', {
        details: 'Be brief.\n\nAsk first.',
        providerKey: VAULT,
        readOnly: true,
      }),
      note(`${VAULT}:n_1`, 'Likes tea.', { details: 'Green, no milk.', providerKey: VAULT }),
      note('n_2', 'Lives in Lisbon.', { details: 'Since 2020.', providerKey: 'comb' }),
    ])

    expect(text).toContain(
      `- [${VAULT}:Rules.md] Rules\n  > Be brief.\n  > \n  > Ask first.\n- [${VAULT}:n_1] Likes tea.\n- [n_2] Lives in Lisbon.`,
    )
    expect(text).not.toContain('Green')
    expect(text).not.toContain('Since 2020')
  })

  it('is empty when there are no notes, so the opening carries nothing', () => {
    expect(memoryOpeningText([])).toBe('')
  })
})
