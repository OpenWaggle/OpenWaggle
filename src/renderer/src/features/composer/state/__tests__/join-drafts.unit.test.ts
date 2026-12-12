// @vitest-environment jsdom
import { describe, expect, it } from 'vitest'
import { joinDrafts } from '../removed-session-draft'

const draft = (input: string) => ({ input, attachments: [], wagglePreset: null })

describe('joinDrafts', () => {
  it('puts the second text after the first', () => {
    expect(joinDrafts(draft('typed here'), draft('returned')).input).toBe('typed here\n\nreturned')
  })

  // The same paragraph twice is what the user wrote; a return is filed once by its id
  // (`draft-returns-once.component.test.tsx`), not by comparing its text.
  it.each([
    ['the same text', 'returned', 'returned\n\nreturned'],
    ['text that already ends with it', 'Fix A.\n\nreturned', 'Fix A.\n\nreturned\n\nreturned'],
  ])('joins %s', (_case, held, expected) => {
    expect(joinDrafts(draft(held), draft('returned')).input).toBe(expected)
  })
})
