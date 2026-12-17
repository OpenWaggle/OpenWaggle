import { describe, expect, it } from 'vitest'
import { PERSONAL_NOTES } from '../../../domain/memory/note'
import { createSearchNotesTool } from '../search-notes-tool'
import { recordingProvider, userPage } from './read-only-pages.test-support'

describe('search_notes over pages (#622 decision 24)', () => {
  it("returns a page's title with its matching passage, marked read-only when the user wrote it", async () => {
    const page = userPage({ details: 'Long page.\n\n## Seats\nWindow seat, always.' })
    const { provider } = recordingProvider(
      [],
      [{ note: page, score: 3.5, passage: 'Window seat, always.' }],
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
          readOnly: true,
          passage: 'Window seat, always.',
        },
      ],
    })
    expect(result.text).toContain(
      `- [${page.id}] Travel (on demand; the user's own page, read-only)\n  > Window seat, always.`,
    )
  })
})
