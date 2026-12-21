import { describe, expect, it } from 'vitest'
import { PERSONAL_NOTES } from '../../../domain/memory/note'
import { createSearchNotesTool } from '../search-notes-tool'
import { recordingProvider, userPage, VAULT_PROVIDER_KEY } from './read-only-notes.test-support'

describe('search_notes over an extension provider (ADR 0097)', () => {
  it("returns a note's text with its matching passage, marked read-only and with its provider", async () => {
    const page = userPage({ details: 'Long page.\n\n## Seats\nWindow seat, always.' })
    const { provider } = recordingProvider(
      [],
      [{ note: page, score: 3.5, passage: 'Window seat,\nalways.' }],
    )
    const tool = createSearchNotesTool({ reads: [PERSONAL_NOTES], provider })

    const result = await tool.execute({ query: 'seat' })

    expect(result.details).toEqual({
      kind: 'searched',
      query: 'seat',
      notes: [
        {
          scope: 'personal',
          noteId: page.id,
          text: 'Travel',
          load: 'on-demand',
          providerKey: VAULT_PROVIDER_KEY,
          readOnly: true,
          passage: 'Window seat,\nalways.',
        },
      ],
    })
    expect(result.text).toContain(
      `- [${page.id}] Travel (on demand; written by the user; read-only)\n  > Window seat,\n  > always.`,
    )
  })
})
