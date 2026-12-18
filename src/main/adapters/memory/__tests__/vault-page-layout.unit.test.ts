import * as Effect from 'effect/Effect'
import { describe, expect, it } from 'vitest'
import { type Note, NoteId, PERSONAL_NOTES } from '../../../domain/memory/note'
import { agentNote, headerOf, testVault } from './vault-test-support'

/** Obsidian 1.15 infers a property as a date and time only from exactly this form (local time). */
const OBSIDIAN_DATETIME = /^\d{4}-[01]\d-[0-3]\dT[0-2]\d:[0-5]\d$/
const MINUTE_MS = 60_000

/** An agent page in the layout OpenWaggle wrote before 2026-12-18: Comb's header, empty body. */
const OLD_LAYOUT_PAGE = [
  '---',
  'type: Note',
  'description: "Confirmed: deploys go through staging first."',
  'generated:',
  '  by: openwaggle/agent',
  '  at: 2026-12-18T08:12:04.149Z',
  'verified:',
  '  by: human:user',
  '  at: 2026-12-18T08:13:00.000Z',
  'x-openwaggle-id: n_01ma43ak5shvmzz1ax7sp49jsz',
  'x-openwaggle-source-session: chat-1',
  'x-openwaggle-environment: env-home',
  'x-openwaggle-created: 2026-12-18T08:10:00.000Z',
  'tags: [deploys]  # mine',
  '---',
  'Staging runs the full suite.',
  '',
].join('\n')

function propertiesOf(page: string) {
  const header = headerOf(page)
  if (typeof header !== 'object' || header === null) throw new Error('No properties')
  return Object.fromEntries(Object.entries(header))
}

describe("the agent's pages read well in Obsidian (#622 decision 24, 2026-12-18)", () => {
  it('writes the note as the first line, details after a blank line, and short flat properties', async () => {
    const vault = await testVault()
    const note = agentNote({ details: 'Even when the user writes in English.' })

    await vault.save(note)

    const page = await vault.read('OpenWaggle/Answers in Spanish.md')
    const properties = propertiesOf(page)
    expect(Object.keys(properties).sort()).toEqual([
      'memory-environment',
      'memory-id',
      'memory-saved',
      'memory-source',
      'openwaggle',
    ])
    expect(properties).toMatchObject({
      'memory-id': note.id,
      openwaggle: 'always',
      'memory-source': 'chat-1',
      'memory-environment': 'env-home',
    })
    expect(properties['memory-saved']).toMatch(OBSIDIAN_DATETIME)
    expect(
      page.endsWith('---\nAnswers in Spanish.\n\nEven when the user writes in English.\n'),
    ).toBe(true)
    expect(await vault.list()).toEqual([note])
  })

  it('keeps every field of the note in properties Obsidian shows as text and dates, none nested', async () => {
    const vault = await testVault()
    const saved = Date.UTC(2026, 11, 18, 9, 30)
    const note = agentNote({
      text: 'Confirmed: deploys go through staging first.',
      details: 'Said in the release chat.\n\n- uses `bun run`\n- see [[Travel]]',
      load: 'on-demand',
      generatedBy: 'user',
      createdAt: saved - 3 * MINUTE_MS,
      updatedAt: saved,
      confirmedByUserAt: saved + MINUTE_MS,
      expiresAt: Date.UTC(2027, 0, 11, 18),
    })

    await vault.save(note)

    const [file] = await vault.files()
    const page = await vault.read(file ?? '')
    const properties = propertiesOf(page)
    expect(Object.keys(properties).sort()).toEqual([
      'memory-author',
      'memory-confirmed',
      'memory-created',
      'memory-environment',
      'memory-expires',
      'memory-id',
      'memory-saved',
      'memory-source',
    ])
    for (const value of Object.values(properties)) expect(typeof value).toBe('string')
    for (const key of ['memory-saved', 'memory-created', 'memory-confirmed', 'memory-expires']) {
      expect(properties[key]).toMatch(OBSIDIAN_DATETIME)
    }
    expect(properties['memory-author']).toBe('user')
    expect(page).toContain(
      '---\nConfirmed: deploys go through staging first.\n\nSaid in the release chat.\n\n- uses `bun run`\n- see [[Travel]]\n',
    )
    expect(await vault.list()).toEqual([note])
  })

  it('keeps times to the minute, the precision Obsidian shows', async () => {
    const vault = await testVault()
    const note = agentNote()
    await vault.save({ ...note, updatedAt: note.updatedAt + 45_123 })

    const [listed] = await vault.list()

    expect(listed?.updatedAt).toBe(note.updatedAt)
  })

  it('records where an imported note came from as flat text, kept on a pin and an edit', async () => {
    const vault = await testVault()
    const { sourceSessionId: _none, ...rest } = agentNote({
      load: 'on-demand',
      generatedBy: 'user',
    })
    const imported: Note = { ...rest, importedFrom: 'Hermes MEMORY.md (profile work)' }
    const file = 'OpenWaggle/Answers in Spanish.md'

    await vault.save(imported)
    expect(propertiesOf(await vault.read(file))).toMatchObject({
      'memory-imported-from': 'Hermes MEMORY.md (profile work)',
      'memory-author': 'user',
    })
    expect(await vault.list()).toEqual([imported])

    await vault.save({ ...imported, load: 'always' })
    await vault.save({ ...imported, details: 'Unless asked.' })

    expect(propertiesOf(await vault.read(file))).toMatchObject({
      'memory-imported-from': 'Hermes MEMORY.md (profile work)',
    })
    expect(await vault.list()).toEqual([{ ...imported, details: 'Unless asked.' }])
    const { importedFrom: _gone, ...unmarked } = imported
    await vault.save(unmarked)
    expect(propertiesOf(await vault.read(file))).not.toHaveProperty('memory-imported-from')
  })

  it('reads the text from the first line the person edited, and keeps keys they added on a pin', async () => {
    const vault = await testVault()
    const note = agentNote({ load: 'on-demand' })
    await vault.save(note)
    const file = 'OpenWaggle/Answers in Spanish.md'
    const edited = (await vault.read(file))
      .replace('---\n', '---\ntags: [language]  # mine\n')
      .replace('Answers in Spanish.\n', 'Answers in Spanish, mostly.\n\nUnless asked.\n')
    await vault.write(file, edited)

    const [read] = await vault.list()
    expect(read).toMatchObject({ id: note.id, text: 'Answers in Spanish, mostly.' })
    expect(read?.details).toBe('Unless asked.')
    if (!read) throw new Error('Expected the note')
    await vault.save({ ...read, load: 'always' })

    const pinned = await vault.read(file)
    expect(pinned).toContain('tags: [language]  # mine\n')
    expect(propertiesOf(pinned)).toMatchObject({ openwaggle: 'always', 'memory-id': note.id })
    expect(pinned.endsWith('---\nAnswers in Spanish, mostly.\n\nUnless asked.\n')).toBe(true)
  })

  it("reads a page with OpenWaggle's ID but no text as the user's page", async () => {
    const vault = await testVault()
    const note = agentNote()
    await vault.save(note)
    const file = 'OpenWaggle/Answers in Spanish.md'
    const page = await vault.read(file)
    await vault.write(file, page.slice(0, page.lastIndexOf('---\n') + 4))

    const [read] = await vault.list()

    expect(read).toMatchObject({ readOnly: true, text: 'Answers in Spanish' })
  })
})

describe('agent pages in the earlier layout (Comb fields, text in description)', () => {
  const id = NoteId('n_01ma43ak5shvmzz1ax7sp49jsz')
  const file = 'OpenWaggle/Confirmed deploys go through staging first.md'

  it('lists and finds them with every field', async () => {
    const vault = await testVault()
    await vault.write(file, OLD_LAYOUT_PAGE)

    expect(await vault.list()).toEqual([
      {
        id,
        environmentId: 'env-home',
        text: 'Confirmed: deploys go through staging first.',
        details: 'Staging runs the full suite.',
        load: 'on-demand',
        sourceSessionId: 'chat-1',
        createdAt: Date.parse('2026-12-18T08:10:00.000Z'),
        updatedAt: Date.parse('2026-12-18T08:12:04.149Z'),
        generatedBy: 'agent',
        confirmedByUserAt: Date.parse('2026-12-18T08:13:00.000Z'),
      },
    ])
    expect((await vault.search('staging suite')).map((result) => result.note.id)).toEqual([id])
  })

  it('rewrites one in the new layout on a correction, keeping the keys the person added', async () => {
    const vault = await testVault()
    await vault.write(file, OLD_LAYOUT_PAGE)
    const [old] = await vault.list()
    if (!old) throw new Error('Expected the note')

    await vault.save({
      ...old,
      text: 'Deploys go through staging, always.',
      updatedAt: old.updatedAt,
    })

    expect(await vault.files()).toEqual(['OpenWaggle/Deploys go through staging, always.md'])
    const page = await vault.read('OpenWaggle/Deploys go through staging, always.md')
    expect(page).toContain('tags: [deploys]  # mine\n')
    const properties = propertiesOf(page)
    for (const key of ['type', 'description', 'generated', 'verified']) {
      expect(properties).not.toHaveProperty(key)
    }
    expect(Object.keys(properties).filter((key) => key.startsWith('x-openwaggle'))).toEqual([])
    expect(properties).toMatchObject({ 'memory-id': id, 'memory-source': 'chat-1' })
    expect(properties['memory-confirmed']).toMatch(OBSIDIAN_DATETIME)
    expect(
      page.endsWith('---\nDeploys go through staging, always.\n\nStaging runs the full suite.\n'),
    ).toBe(true)
  })

  it('pins one in the new layout, and removes it', async () => {
    const vault = await testVault()
    await vault.write(file, OLD_LAYOUT_PAGE)
    const [old] = await vault.list()
    if (!old) throw new Error('Expected the note')

    await vault.save({ ...old, load: 'always' })

    expect(propertiesOf(await vault.read(file))).toMatchObject({
      openwaggle: 'always',
      'memory-id': id,
    })
    expect(await vault.list({ load: 'always' })).toMatchObject([{ id, load: 'always' }])
    const { deleted } = await Effect.runPromise(
      vault.provider.delete({ scope: PERSONAL_NOTES, ids: [id] }),
    )
    expect(deleted).toEqual([id])
    expect(await vault.files()).toEqual([])
  })
})
