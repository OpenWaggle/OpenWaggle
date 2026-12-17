import { describe, expect, it } from 'vitest'
import { type Note, NoteId } from '../../../domain/memory/note'
import { harness } from './save-note-approval.test-support'

/** What a test passes `save_note`. */
interface SaveNoteArgs {
  readonly text?: string
  readonly replaces?: readonly string[]
}

describe('save_note reads the notes it changes again after the approval', () => {
  /** A saved note, then a correction or removal of it the user approves. */
  async function approvedChange(args: (noteId: NoteId) => SaveNoteArgs) {
    const setup = await harness([{ kind: 'go-ahead' }, { kind: 'approved' }])
    const saved = await setup.tool.execute({ text: 'Answers in French.' })
    if (saved.details?.kind !== 'saved') throw new Error('The note was not saved.')
    const noteId = NoteId(saved.details.noteId)
    const [stored] = await setup.notes()
    if (!stored) throw new Error('The note is not stored.')
    const run = () => setup.tool.execute(args(noteId))
    return { ...setup, noteId, stored, run }
  }

  const correction = (noteId: NoteId) => ({ text: 'Answers in Spanish.', replaces: [noteId] })
  const removal = (noteId: NoteId) => ({ replaces: [noteId] })

  it.each([
    ['correction', correction, /^The note was not saved: The notes it names changed/],
    ['removal', removal, /^The notes were not removed: The notes it names changed/],
  ] as const)(
    'changes nothing when the note was edited before the user approved a %s',
    async (_label, args, message) => {
      const { run, stored, notes, written, onceWhileAsking, saveDirectly } =
        await approvedChange(args)
      const edited: Note = { ...stored, text: 'Answers in Portuguese.', generatedBy: 'user' }
      onceWhileAsking(() => saveDirectly(edited))

      const result = await run()

      expect(result).toMatchObject({ isError: true, details: null })
      expect(result.text).toMatch(message)
      expect((await notes()).map((note) => note.text)).toEqual(['Answers in Portuguese.'])
      expect(written).toHaveLength(1)
    },
  )

  it.each([
    ['correction', correction, []],
    ['removal', removal, []],
  ] as const)(
    'changes nothing when the note was deleted before the user approved a %s',
    async (_label, args, left) => {
      const { run, noteId, notes, written, onceWhileAsking, deleteDirectly } =
        await approvedChange(args)
      onceWhileAsking(() => deleteDirectly(noteId))

      const result = await run()

      expect(result).toMatchObject({ isError: true, details: null })
      expect(result.text).toContain('changed while it waited')
      expect(await notes()).toEqual(left)
      expect(written).toHaveLength(1)
    },
  )

  it('records the notes as they are after the approval, for Undo', async () => {
    const { run, stored, onceWhileAsking, saveDirectly } = await approvedChange(correction)
    // Pinning off in Settings meanwhile changes neither text nor details.
    const unpinned: Note = { ...stored, load: 'on-demand' }
    onceWhileAsking(() => saveDirectly(unpinned))

    const result = await run()

    expect(result.details).toMatchObject({
      kind: 'saved',
      text: 'Answers in Spanish.',
      replaced: [expect.objectContaining({ id: stored.id, load: 'on-demand' })],
    })
  })
})
