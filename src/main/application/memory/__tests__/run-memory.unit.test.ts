import { writeFile } from 'node:fs/promises'
import path from 'node:path'
import { SessionId } from '@shared/types/brand'
import type { NoteToolDetails } from '@shared/types/memory'
import { DEFAULT_SETTINGS } from '@shared/types/settings'
import * as Effect from 'effect/Effect'
import { describe, expect, it } from 'vitest'
import { createCombMemoryProvider } from '../../../adapters/memory/comb-memory-provider'
import { createFileMemoryActivityLog } from '../../../adapters/memory/file-memory-activity-log'
import { createFileSeenNotesStore } from '../../../adapters/memory/file-seen-notes-store'
import { NOTE_TEXT_MAX_LENGTH, NoteId, PERSONAL_NOTES } from '../../../domain/memory/note'
import { groupNotesForPage } from '../../../domain/memory/notes-page-groups'
import type { AgentKernelRunMemory } from '../../../ports/agent-kernel-memory'
import { temporaryTestDirectory } from '../../../test-support/temporary-test-directory'
import { prepareRunMemory } from '../run-memory'
import { recordingProvider, userPage } from './read-only-notes.test-support'

const chat = {
  id: SessionId('chat-1'),
  projectPath: null,
  chatFolderPath: '/home/.openwaggle/chats/2026-12-15-trip-chat0001',
}
const projectSession = { id: SessionId('project-1'), projectPath: '/repo' }
const memoryOff = {
  ...DEFAULT_SETTINGS,
  memoryInChats: false,
  memoryPersonalNotesInProjects: false,
}
const memoryOn = { ...memoryOff, memoryInChats: true }
const personalInProjects = { ...memoryOn, memoryPersonalNotesInProjects: true }
const environment = { current: () => Effect.succeed('env-home') }

async function harness(options: { readonly broken?: boolean; readonly now?: () => number } = {}) {
  const root = await temporaryTestDirectory('run-memory-')
  const personalFolder = path.join(root, 'personal')
  // A file where the folder should be: every read and write fails, as an unavailable store does.
  if (options.broken) await writeFile(personalFolder, 'not a folder')
  const clock = options.now ? { now: options.now } : {}
  const provider = createCombMemoryProvider({ personalFolder, ...clock })
  const seenNotes = createFileSeenNotesStore(path.join(root, 'seen-notes'))
  const activity = createFileMemoryActivityLog(path.join(root, 'activity.json'))
  const prepare = (overrides: Partial<Parameters<typeof prepareRunMemory>[0]> = {}) =>
    Effect.runPromise(
      prepareRunMemory({
        settings: memoryOn,
        session: chat,
        worker: false,
        scheduledTask: false,
        provider,
        environment,
        seenNotes,
        activity,
        ...clock,
        approval: { decide: () => Promise.resolve({ kind: 'go-ahead' }) },
        ...overrides,
      }),
    )
  const personalNotes = async () =>
    (await Effect.runPromise(provider.list({ scope: PERSONAL_NOTES }))).notes
  const counted = () => Effect.runPromise(activity.since(0))
  return { provider, prepare, personalNotes, counted }
}

// The longest note: 3 fit the lowest limit, 400 tokens, so few synced saves pass it (PR #640 CI).
const longNote = (index: number) =>
  `Note ${String(index).padStart(2, '0')} ${'x'.repeat(NOTE_TEXT_MAX_LENGTH - 'Note 00 '.length)}`

function toolOf(memory: AgentKernelRunMemory | undefined, name: string) {
  const tool = memory?.tools.find((candidate) => candidate.name === name)
  if (!tool) throw new Error(`The Run has no ${name} tool`)
  return tool
}

function savedId(details: NoteToolDetails | null) {
  if (details?.kind !== 'saved') throw new Error('Expected a saved note')
  return details.noteId
}

describe("a Chat Run's Memory", () => {
  it('saves a note from one Chat that opens the next Chat', async () => {
    const { prepare, personalNotes, counted } = await harness()
    const first = await prepare()
    expect(first?.opening).toEqual({
      kind: 'loaded',
      text: '',
      sets: [{ scope: 'personal', loaded: 0, overLimit: 0 }],
      notes: [],
    })
    expect(first?.tools.map((tool) => tool.name)).toEqual(['save_note', 'search_notes'])

    const result = await toolOf(first, 'save_note').execute({ text: 'Answers in\nSpanish.' })

    expect(result.isError).toBeUndefined()
    expect(result.details).toMatchObject({
      kind: 'saved',
      scope: 'personal',
      text: 'Answers in Spanish.',
      note: { text: 'Answers in Spanish.', sourceSessionId: 'chat-1', generatedBy: 'agent' },
    })
    const id = savedId(result.details)
    expect(await personalNotes()).toEqual([
      expect.objectContaining({
        id,
        text: 'Answers in Spanish.',
        load: 'always',
        sourceSessionId: 'chat-1',
        environmentId: 'env-home',
        generatedBy: 'agent',
      }),
    ])
    // The Memory page counts the save, by its note ID only (#622 decision 18).
    expect(await counted()).toEqual([{ kind: 'saved', at: expect.any(Number), noteId: id }])
    const next = await prepare({ session: { ...chat, id: SessionId('chat-2') } })
    expect(next?.opening).toMatchObject({
      kind: 'loaded',
      text: expect.stringContaining(`- [${id}] Answers in Spanish.`),
      sets: [{ scope: 'personal', loaded: 1, overLimit: 0 }],
      notes: [{ scope: 'personal', noteId: id, text: 'Answers in Spanish.' }],
    })
  })

  it('keeps an on-demand note out of the opening, and search_notes finds it', async () => {
    const { prepare } = await harness()
    const memory = await prepare()
    const saved = await toolOf(memory, 'save_note').execute({
      text: 'Passport number is in the safe.',
      load: 'on-demand',
    })
    expect((await prepare())?.opening).toMatchObject({ kind: 'loaded', text: '' })

    const found = await toolOf(memory, 'search_notes').execute({ query: 'passport' })

    expect(found.isError).toBeUndefined()
    expect(found.details).toEqual({
      kind: 'searched',
      query: 'passport',
      notes: [
        {
          scope: 'personal',
          noteId: savedId(saved.details),
          text: 'Passport number is in the safe.',
          load: 'on-demand',
          sourceSessionId: 'chat-1',
        },
      ],
    })
    expect(found.text).toContain(
      `- [${savedId(saved.details)}] Passport number is in the safe. (on demand; saved from Session chat-1)`,
    )
    const nothing = await toolOf(memory, 'search_notes').execute({ query: 'visa' })
    expect(nothing).toMatchObject({ text: 'No saved note matches "visa".' })
  })

  it.each([
    ['an empty query', { query: '  ' }],
    ['a limit it does not offer', { query: 'tea', limit: 500 }],
  ])('refuses a search with %s and tells the agent why', async (_label, args) => {
    const { prepare } = await harness()
    const result = await toolOf(await prepare(), 'search_notes').execute(args)
    expect(result).toMatchObject({ isError: true, details: null })
    expect(result.text).toMatch(/not searched/i)
  })

  it.each([
    ['empty text', { text: ' ' }],
    ['no text', { details: 'only details' }],
    ['an unknown load kind', { text: 'Fine', load: 'sometimes' }],
  ])('refuses a save with %s and tells the agent why', async (_label, args) => {
    const { prepare } = await harness()
    const result = await toolOf(await prepare(), 'save_note').execute(args)
    expect(result).toMatchObject({ isError: true, details: null })
    expect(result.text).toMatch(/not saved/i)
  })

  // A Memory failure never blocks a reply (#622, agreed before the review).
  it('carries on without notes when the provider cannot be read or written', async () => {
    const { prepare } = await harness({ broken: true })
    const memory = await prepare()
    expect(memory?.opening.kind).toBe('unavailable')
    const result = await toolOf(memory, 'save_note').execute({ text: 'Answers in Spanish.' })
    expect(result).toMatchObject({ isError: true, details: null })
    expect(result.text).toMatch(/not saved/i)
    const search = await toolOf(memory, 'search_notes').execute({ query: 'Spanish' })
    expect(search).toMatchObject({ isError: true, details: null })
  })
})

describe('Memory by Session kind and Run (#622 decisions 4 and 10)', () => {
  it.each([
    ['a Worker in a Chat', { worker: true }, /Worker.*put anything worth keeping in your result/],
    [
      'a Heartbeat Run in a Chat',
      { scheduledTask: true },
      /Scheduled task.*name anything worth keeping in your reply/,
    ],
    [
      'a Waggle Run in a project',
      { waggle: true, session: projectSession, settings: personalInProjects },
      /Waggle.*suggest saving it after the Waggle ends/,
    ],
    [
      'a Session in a project',
      { session: projectSession, settings: personalInProjects },
      /notes are not kept for this project/,
    ],
  ] as const)(
    'gives %s the notes its Session reads and only search_notes',
    async (_label, overrides, guidance) => {
      const { prepare } = await harness()
      await toolOf(await prepare(), 'save_note').execute({ text: 'Answers in Spanish.' })

      const memory = await prepare(overrides)

      expect(memory?.opening).toMatchObject({
        text: expect.stringContaining('Answers in Spanish.'),
      })
      expect(memory?.tools.map((tool) => tool.name)).toEqual(['search_notes'])
      expect(toolOf(memory, 'search_notes').description).toMatch(/^Search your saved notes/)
      expect(toolOf(memory, 'search_notes').description).toMatch(guidance)
    },
  )

  it.each([
    ['Memory is off for Chats', { settings: memoryOff }],
    // No note tools, so no note rows and no first-save explanation (#622 decisions 17 and 20).
    [
      'an existing user chose Not now in the dialog after the update',
      { settings: { ...memoryOff, memoryExistingUserSetup: 'answered' } },
    ],
    ['the Agent definition says memory: false', { agentMemoryOff: true }],
    ['a Worker whose Agent definition says memory: false', { worker: true, agentMemoryOff: true }],
    ['a Session in a project with Personal notes in projects off', { session: projectSession }],
    [
      'a project that does not use Personal notes',
      {
        session: projectSession,
        settings: {
          ...personalInProjects,
          memoryByProject: { '/repo': { usePersonalNotes: false } },
        },
      },
    ],
    // Project notes are stage 7: the switch is stored, and no Run reads or saves them yet.
    [
      'a project that keeps notes, before Project notes ship',
      {
        session: projectSession,
        settings: {
          ...memoryOn,
          memoryByProject: { '/repo': { usePersonalNotes: false, keepProjectNotes: true } },
        },
      },
    ],
  ] as const)('is none when %s', async (_label, overrides) => {
    const { prepare } = await harness()
    await expect(prepare(overrides)).resolves.toBeUndefined()
  })
})

describe('the always-loaded limit (#622 decision 16)', () => {
  it('fails a save that would pass the limit with what the agent can do, and drops nothing', async () => {
    const { prepare, personalNotes } = await harness()
    const memory = await prepare({ settings: { ...memoryOn, memoryAlwaysLoadedLimit: 400 } })
    const saveNote = toolOf(memory, 'save_note')
    for (let index = 1; index <= 3; index += 1) {
      expect((await saveNote.execute({ text: longNote(index) })).isError).toBeUndefined()
    }

    const refused = await saveNote.execute({ text: longNote(4) })

    expect(refused).toMatchObject({ isError: true, details: null })
    expect(refused.text).toMatch(/over their limit of 400/)
    expect(refused.text).toMatch(/Shorten the note, merge it .* or save it with load "on-demand"/)
    expect(await personalNotes()).toHaveLength(3)
    const onDemand = await saveNote.execute({ text: longNote(4), load: 'on-demand' })
    expect(onDemand.isError).toBeUndefined()
  })

  it('opens with the pinned notes in order up to a lowered limit, and counts the rest', async () => {
    const { prepare, personalNotes } = await harness()
    const saveNote = toolOf(await prepare(), 'save_note')
    for (let index = 1; index <= 5; index += 1) await saveNote.execute({ text: longNote(index) })

    const lowered = await prepare({ settings: { ...memoryOn, memoryAlwaysLoadedLimit: 400 } })

    expect(lowered?.opening).toMatchObject({
      sets: [{ scope: 'personal', loaded: 3, overLimit: 2 }],
    })
    const text = lowered?.opening.kind === 'loaded' ? lowered.opening.text : ''
    expect(text).toContain(longNote(3))
    expect(text).not.toContain(longNote(4))
    expect(await personalNotes()).toHaveLength(5)
  })
})

describe('a pinned page too long for the limit', () => {
  it('is left out and counted, and the notes after it still load', async () => {
    const { prepare } = await harness()
    const page = userPage({ load: 'always', details: 'x'.repeat(3 * 400) })
    const short = userPage({ id: NoteId(`${page.id}-2`), load: 'always', text: 'Short page' })

    const memory = await prepare({
      provider: recordingProvider([page, short]).provider,
      settings: { ...memoryOn, memoryAlwaysLoadedLimit: 400 },
    })

    expect(memory?.opening).toMatchObject({
      sets: [{ scope: 'personal', loaded: 1, overLimit: 1 }],
      notes: [{ text: 'Short page' }],
    })
    // The Memory page marks the same one.
    expect([...groupNotesForPage([page, short], 0, 400).overLimitIds]).toEqual([page.id])
  })
})

describe('note updates and expiry (#622 decisions 3 and 23)', () => {
  it('never reports a note that expired before the next Run as added', async () => {
    let now = new Date(2026, 11, 15, 10, 0).getTime()
    const { prepare } = await harness({ now: () => now })
    const other = { session: { ...chat, id: SessionId('chat-2') } }
    expect((await prepare())?.pendingUpdates).toEqual([])
    const saveNote = toolOf(await prepare(other), 'save_note')
    await saveNote.execute({ text: 'Is in Rome this week.', until: '2026-12-15T12:00' })
    await saveNote.execute({ text: 'Likes tea.' })

    const before = await prepare()
    now = new Date(2026, 11, 15, 13, 0).getTime()
    const after = await prepare()

    const added = (memory: AgentKernelRunMemory | undefined) =>
      memory?.pendingUpdates
        .flatMap((update) => update.details.added.map((note) => note.text))
        .toSorted()
    expect(added(before)).toEqual(['Is in Rome this week.', 'Likes tea.'])
    expect(added(after)).toEqual(['Likes tea.'])
    expect(after?.opening).toMatchObject({ text: expect.not.stringContaining('Rome') })
  })

  it('never reports notes left out by the always-loaded limit as added', async () => {
    const { prepare } = await harness()
    const saveNote = toolOf(
      await prepare({ session: { ...chat, id: SessionId('chat-2') } }),
      'save_note',
    )
    for (let index = 1; index <= 5; index += 1) await saveNote.execute({ text: longNote(index) })

    const lowered = await prepare({ settings: { ...memoryOn, memoryAlwaysLoadedLimit: 400 } })

    expect(lowered?.opening).toMatchObject({ sets: [{ loaded: 3, overLimit: 2 }] })
    expect(lowered?.pendingUpdates[0]?.details.counts.added).toBe(3)
  })
})
