import { readdir, readFile } from 'node:fs/promises'
import path from 'node:path'
import * as Effect from 'effect/Effect'
import { describe, expect, it } from 'vitest'
import { createCombMemoryProvider } from '../../../adapters/memory/comb-memory-provider'
import type { OwnNoteWrite } from '../../../domain/memory/note-changes'
import { PERSONAL_NOTES } from '../../../domain/memory/note'
import { temporaryTestDirectory } from '../../../test-support/temporary-test-directory'
import type { NoteMutation, NoteMutationDecision } from '../note-mutation-approval'
import { createSaveNoteTool } from '../save-note-tool'

const NOW = Date.UTC(2026, 11, 15, 12)
const API_KEY = 'sk-A1b2C3d4E5f6G7h8I9j0K1l2'
/** Tokens: room for one long note, not two. */
const LIMIT = 150

/** save_note over Comb with an approval that records what it was asked and answers `answers`. */
async function harness(answers: readonly NoteMutationDecision[] = []) {
  const folder = path.join(await temporaryTestDirectory('save-note-approval-'), 'personal')
  const provider = createCombMemoryProvider({ personalFolder: folder, now: () => NOW })
  const asked: NoteMutation[] = []
  const written: OwnNoteWrite[] = []
  let answered = 0
  /** Runs once while the card waits, before the user's answer arrives. */
  let whileAsking: (() => Promise<unknown>) | undefined
  const tool = createSaveNoteTool({
    scope: PERSONAL_NOTES,
    sourceSessionId: 'chat-1',
    provider,
    environment: { current: () => Effect.succeed('env-home') },
    alwaysLoadedLimit: LIMIT,
    approval: {
      decide: async (mutation) => {
        asked.push(mutation)
        const answer = answers[answered] ?? { kind: 'go-ahead' }
        answered += 1
        const waiting = whileAsking
        whileAsking = undefined
        await waiting?.()
        return answer
      },
    },
    onWritten: (write) => Effect.sync(() => void written.push(write)),
    now: () => NOW,
  })
  const notes = async () =>
    (await Effect.runPromise(provider.list({ scope: PERSONAL_NOTES, expiry: 'all' }))).notes
  const folderText = async () => {
    const names = await readdir(folder).catch(() => [])
    const texts = await Promise.all(names.map((name) => readFile(path.join(folder, name), 'utf8')))
    return texts.join('\n')
  }
  const onceWhileAsking = (run: () => Promise<unknown>) => {
    whileAsking = run
  }
  return { tool, asked, written, notes, folderText, onceWhileAsking }
}

/** A note that takes most of the limit on its own. */
const LONG_TEXT = `Keeps ${'a long list of preferences '.repeat(12)}`.slice(0, 280).trim()

describe('save_note: secrets, then the limit, then the approval, then the write', () => {
  // The approval's answer decides what the save does and what the agent reads.
  it.each([
    [
      'declined',
      { kind: 'declined' },
      { details: { kind: 'declined', change: 'save', scope: 'personal', text: 'Booking QX7K2P' } },
      /chose not to save/,
      [],
    ],
    [
      'unanswered',
      { kind: 'unanswered' },
      { isError: true, details: null },
      /not saved.*before they answered/,
      [],
    ],
    [
      'edited to nothing',
      { kind: 'approved', editedText: '  ' },
      { isError: true, details: null },
      /edit cannot be saved/,
      [],
    ],
    [
      'approved',
      { kind: 'approved' },
      { details: { kind: 'saved', text: 'Booking QX7K2P', confirmedByUser: true } },
      /^The user approved this note\. Saved/,
      [{ text: 'Booking QX7K2P', generatedBy: 'agent', confirmedByUserAt: NOW }],
    ],
  ] as const)('handles a save the user %s', async (_label, decision, result, text, saved) => {
    const { tool, notes } = await harness([decision])
    const answered = await tool.execute({ text: 'Booking QX7K2P' })
    expect(answered).toMatchObject(result)
    expect(answered.text).toMatch(text)
    expect(await notes()).toEqual(saved.map((note) => expect.objectContaining(note)))
  })

  it('asks with the scrubbed text and reports the removed kinds for the row', async () => {
    const { tool, asked, notes, folderText } = await harness([{ kind: 'approved' }])

    const result = await tool.execute({ text: `OpenAI key for side projects is ${API_KEY}` })

    expect(asked).toEqual([
      { kind: 'save', text: 'OpenAI key for side projects is [REDACTED_API_KEY]', replaces: [] },
    ])
    expect(result.details).toMatchObject({
      kind: 'saved',
      text: 'OpenAI key for side projects is [REDACTED_API_KEY]',
      confirmedByUser: true,
      removedSecrets: ['api-key'],
    })
    expect(result.text).toMatch(/^The user approved this note\. Saved to Personal notes/)
    expect(result.text).toContain('Removed before saving: an API key')
    expect((await notes()).map((note) => note.text)).toEqual([
      'OpenAI key for side projects is [REDACTED_API_KEY]',
    ])
    expect(JSON.stringify({ asked, result })).not.toContain(API_KEY)
    expect(await folderText()).not.toContain(API_KEY)
  })

  it('asks with the scrubbed details it saves with the note', async () => {
    const { tool, asked, notes } = await harness([{ kind: 'approved' }])

    await tool.execute({ text: 'Has a side-project key.', details: `The key is ${API_KEY}.` })

    expect(asked).toEqual([
      {
        kind: 'save',
        text: 'Has a side-project key.',
        details: 'The key is [REDACTED_API_KEY].',
        replaces: [],
      },
    ])
    expect(await notes()).toEqual([
      expect.objectContaining({
        details: 'The key is [REDACTED_API_KEY].',
        confirmedByUserAt: NOW,
      }),
    ])
  })

  it('never asks about a note over the always-loaded limit', async () => {
    const { tool, asked, notes } = await harness()
    await tool.execute({ text: LONG_TEXT })

    const result = await tool.execute({ text: `${LONG_TEXT.slice(0, 270)} again` })

    expect(result).toMatchObject({ isError: true, details: null })
    expect(result.text).toContain('over their limit')
    expect(asked).toHaveLength(1)
    expect(await notes()).toHaveLength(1)
  })

  it("scrubs the user's edit again before saving it", async () => {
    const { tool, notes, folderText } = await harness([
      { kind: 'approved', editedText: `Work key ${API_KEY}` },
    ])

    const result = await tool.execute({ text: 'Has a work key.' })

    expect(result.details).toMatchObject({
      kind: 'saved',
      text: 'Work key [REDACTED_API_KEY]',
      confirmedByUser: true,
      editedByUser: true,
      removedSecrets: ['api-key'],
    })
    expect((await notes()).map((note) => [note.text, note.generatedBy])).toEqual([
      ['Work key [REDACTED_API_KEY]', 'user'],
    ])
    expect(await folderText()).not.toContain(API_KEY)
  })

  it('saves nothing when the edit was only a secret', async () => {
    const { tool, notes } = await harness([{ kind: 'approved', editedText: API_KEY }])
    const result = await tool.execute({ text: 'Has a work key.' })
    expect(result).toMatchObject({ isError: true, details: null })
    expect(result.text).toContain("The user's edit cannot be saved")
    expect(result.text).not.toContain(API_KEY)
    expect(await notes()).toEqual([])
  })

  it('checks the edit against the always-loaded limit', async () => {
    const { tool, notes, written } = await harness([
      { kind: 'go-ahead' },
      { kind: 'approved', editedText: `${LONG_TEXT.slice(0, 270)} too` },
    ])
    await tool.execute({ text: LONG_TEXT })

    const result = await tool.execute({ text: 'Short.' })

    expect(result).toMatchObject({ isError: true, details: null })
    expect(result.text).toContain('over their limit')
    expect(await notes()).toHaveLength(1)
    expect(written).toHaveLength(1)
  })

  it('checks the limit again after the user approved, since other saves may have filled it meanwhile', async () => {
    const { tool, notes, written, onceWhileAsking } = await harness([{ kind: 'approved' }])
    onceWhileAsking(() => tool.execute({ text: LONG_TEXT }))

    const result = await tool.execute({ text: `${LONG_TEXT.slice(0, 270)} too` })

    expect(result).toMatchObject({ isError: true, details: null })
    expect(result.text).toContain('over their limit')
    expect((await notes()).map((note) => note.text)).toEqual([LONG_TEXT])
    expect(written).toHaveLength(1)
  })

  it('asks about a correction with the notes it replaces, and keeps them when declined', async () => {
    const { tool, asked, notes } = await harness([{ kind: 'go-ahead' }, { kind: 'declined' }])
    const old = await tool.execute({ text: 'Answers in French.' })
    const oldId = old.details?.kind === 'saved' ? old.details.noteId : ''

    const result = await tool.execute({ text: 'Answers in Spanish.', replaces: [oldId] })

    expect(asked[1]).toEqual({
      kind: 'save',
      text: 'Answers in Spanish.',
      replaces: ['Answers in French.'],
    })
    expect(result.details).toEqual({
      kind: 'declined',
      change: 'save',
      scope: 'personal',
      text: 'Answers in Spanish.',
      noteIds: [oldId],
    })
    expect((await notes()).map((note) => note.text)).toEqual(['Answers in French.'])
  })
})

describe('save_note removals wait for the approval too', () => {
  async function withNote(answer: NoteMutationDecision) {
    const setup = await harness([{ kind: 'go-ahead' }, answer])
    const saved = await setup.tool.execute({ text: 'Lives at 12 Rua Augusta.' })
    const noteId = saved.details?.kind === 'saved' ? saved.details.noteId : ''
    const result = await setup.tool.execute({ replaces: [noteId] })
    return { ...setup, noteId, result }
  }

  it('removes the notes once approved, confirmed by the user, and records the write', async () => {
    const { asked, notes, result, noteId, written } = await withNote({ kind: 'approved' })

    expect(asked[1]).toEqual({ kind: 'remove', texts: ['Lives at 12 Rua Augusta.'] })
    expect(result.details).toMatchObject({ kind: 'removed', confirmedByUser: true })
    expect(result.text).toMatch(/^The user approved this removal\. Removed from Personal notes/)
    expect(await notes()).toEqual([])
    expect(written.at(-1)).toEqual({ removed: [noteId] })
  })

  it('keeps the notes when the user declines', async () => {
    const { notes, result, noteId, written } = await withNote({ kind: 'declined' })

    expect(result.details).toEqual({
      kind: 'declined',
      change: 'remove',
      scope: 'personal',
      text: 'Lives at 12 Rua Augusta.',
      noteIds: [noteId],
    })
    expect(result.text).toContain('chose not to remove')
    expect((await notes()).map((note) => note.id)).toEqual([noteId])
    expect(written).toHaveLength(1)
  })

  it('removes nothing when the Run ends before the user answers', async () => {
    const { notes, result } = await withNote({ kind: 'unanswered' })
    expect(result).toMatchObject({ isError: true, details: null })
    expect(result.text).toMatch(/^The notes were not removed: It needed the user's approval/)
    expect(await notes()).toHaveLength(1)
  })
})
