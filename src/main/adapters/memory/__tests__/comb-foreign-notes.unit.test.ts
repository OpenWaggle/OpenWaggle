import { mkdir, readFile, symlink, writeFile } from 'node:fs/promises'
import path from 'node:path'
import * as Effect from 'effect/Effect'
import { describe, expect, it } from 'vitest'
import { parse } from 'yaml'
import { formatNoteId, PERSONAL_NOTES } from '../../../domain/memory/note'
import { createCombMemoryProvider } from '../comb-memory-provider'
import { NOW, testComb, testNote } from './comb-test-support'
import { okfFindings } from './okf-conformance'

const id = (fill: number) => formatNoteId(Date.UTC(2026, 10, 1), new Uint8Array(10).fill(fill))

/** A note file another tool, or the person in Obsidian, wrote. */
function noteFile(noteId: string, extra: string, description = 'A note.') {
  return [
    '---',
    'type: Note',
    `description: ${description}`,
    'generated:',
    '  by: human:ana',
    '  at: 2026-11-01T09:00:00Z',
    `x-openwaggle-id: ${noteId}`,
    'x-openwaggle-load: always',
    'x-openwaggle-environment: env-laptop',
    'x-openwaggle-created: 2026-11-01T09:00:00Z',
    extra,
    '---',
    'Body text.',
    '',
  ].join('\n')
}

const IDS = {
  kept: id(1),
  deprecated: id(2),
  unknownStatus: id(3),
  duplicate: id(4),
  escaping: id(5),
  folder: id(6),
  mismatched: id(7),
  folded: id(8),
  block: id(9),
  quoted: id(10),
}

/** An Obsidian-style vault: settings, subfolders, other concepts, and notes in every state. */
async function writeVault(vault: string, outside: string) {
  await mkdir(path.join(vault, '.obsidian'), { recursive: true })
  await mkdir(path.join(vault, 'Daily'), { recursive: true })
  await writeFile(path.join(vault, '.obsidian', 'app.json'), '{"livePreview":true}')
  await writeFile(path.join(vault, 'Daily', '2026-12-15.md'), '---\ntype: Daily\n---\nWalked.\n')
  await writeFile(path.join(vault, 'Recipes.md'), '---\ntype: Recipe\ntags: [food]\n---\nSoup.\n')
  await writeFile(path.join(vault, 'README.md'), 'Notes for me.\n')
  const files: Record<string, string> = {
    [IDS.kept]: noteFile(
      IDS.kept,
      'tags:\n  - language # mine\nstatus: draft\nstale_after: 2026-12-01T00:00:00Z\naliases: [es]',
      'Answers in Spanish.',
    ),
    [IDS.deprecated]: noteFile(
      IDS.deprecated,
      `status: deprecated\nsuperseded_by: ${IDS.kept}.md`,
      'Answers in French.',
    ),
    [IDS.unknownStatus]: noteFile(IDS.unknownStatus, 'status: archived', 'Old address.'),
    [IDS.duplicate]: noteFile(IDS.duplicate, 'x-openwaggle-load: on-demand'),
    [IDS.mismatched]: noteFile(IDS.kept, 'x-a: 1'),
    [IDS.folded]: noteFile(
      IDS.folded,
      'x-openwaggle-source-session: null',
      '>-\n  Prefers metric\n  units.',
    ),
    [IDS.block]: noteFile(IDS.block, 'x-c: 3', '|\n  Works from\n  Lisbon.'),
    [IDS.quoted]: noteFile(IDS.quoted, 'x-d: 4', '"Drinks tea\\n  without   sugar."'),
  }
  for (const [noteId, text] of Object.entries(files)) {
    await writeFile(path.join(vault, `${noteId}.md`), text)
  }
  await writeFile(path.join(outside, `${IDS.escaping}.md`), noteFile(IDS.escaping, 'x-b: 2'))
  await symlink(path.join(outside, `${IDS.escaping}.md`), path.join(vault, `${IDS.escaping}.md`))
  await mkdir(path.join(vault, `${IDS.folder}.md`))
}

async function vaultComb() {
  const { root } = await testComb()
  const vault = path.join(root, 'Vault')
  const outside = path.join(root, 'outside')
  await mkdir(vault, { recursive: true })
  await mkdir(outside, { recursive: true })
  await writeVault(vault, outside)
  const provider = createCombMemoryProvider({
    personalFolder: path.join(root, 'personal'),
    chosenFolders: () => Effect.succeed({ personal: vault, projects: {} }),
    now: () => NOW,
  })
  return { vault, outside, provider }
}

describe('Comb in a folder other tools write to', () => {
  it('reads only its readable, current notes from an Obsidian vault', async () => {
    const { provider } = await vaultComb()

    const { notes } = await Effect.runPromise(provider.list({ scope: PERSONAL_NOTES }))

    expect(notes.map((note) => [note.id, note.text])).toEqual([
      [IDS.kept, 'Answers in Spanish.'],
      [IDS.folded, 'Prefers metric units.'],
      [IDS.block, 'Works from Lisbon.'],
      [IDS.quoted, 'Drinks tea without sugar.'],
    ])
    expect(notes[0]).toMatchObject({ generatedBy: 'user', details: 'Body text.' })
    expect(notes[1]?.sourceSessionId).toBeUndefined()
    const found = await Effect.runPromise(
      provider.search({ scope: PERSONAL_NOTES, query: 'french' }),
    )
    expect(found.results).toEqual([])
  })

  it('reads a description written over several lines as one line, and leaves the file as written', async () => {
    const { vault, provider } = await vaultComb()
    const blockFile = path.join(vault, `${IDS.block}.md`)
    const before = await readFile(blockFile, 'utf8')

    const found = await Effect.runPromise(
      provider.search({ scope: PERSONAL_NOTES, query: 'lisbon' }),
    )
    const block = (await Effect.runPromise(provider.list({ scope: PERSONAL_NOTES }))).notes.find(
      (note) => note.id === IDS.block,
    )
    if (!block) throw new Error('The block note was not read')
    expect(found.results.map((result) => result.note.text)).toEqual(['Works from Lisbon.'])
    expect(await readFile(blockFile, 'utf8')).toBe(before)

    await Effect.runPromise(
      provider.save({ scope: PERSONAL_NOTES, note: { ...block, load: 'on-demand' } }),
    )
    const rewritten = await readFile(blockFile, 'utf8')
    expect(rewritten).toContain('description: |\n  Works from\n  Lisbon.\n')
    expect(parse(rewritten.split('---\n')[1] ?? '')).toMatchObject({
      'x-openwaggle-load': 'on-demand',
    })
  })

  it('keeps the keys other tools wrote when it rewrites a note, and writes no OKF lifecycle keys', async () => {
    const { vault, provider } = await vaultComb()
    const [kept] = (await Effect.runPromise(provider.list({ scope: PERSONAL_NOTES }))).notes
    if (!kept) throw new Error('The vault note was not read')

    await Effect.runPromise(
      provider.save({ scope: PERSONAL_NOTES, note: { ...kept, load: 'on-demand' } }),
    )
    const fresh = testNote({ text: 'Likes tea.' })
    await Effect.runPromise(provider.save({ scope: PERSONAL_NOTES, note: fresh }))

    const rewritten = await readFile(path.join(vault, `${IDS.kept}.md`), 'utf8')
    expect(rewritten).toContain('tags:\n  - language # mine\nstatus: draft\n')
    expect(rewritten).toContain('stale_after: 2026-12-01T00:00:00Z\naliases: [es]\n')
    expect(rewritten).toContain('generated:\n  by: human:ana\n  at: 2026-11-01T09:00:00Z\n')
    expect(parse(rewritten.split('---\n')[1] ?? '')).toMatchObject({
      'x-openwaggle-load': 'on-demand',
    })
    const freshFile = await readFile(path.join(vault, `${fresh.id}.md`), 'utf8')
    for (const key of ['status', 'superseded_by', 'stale_after']) {
      expect(freshFile).not.toContain(`${key}:`)
    }
    const deprecated = await readFile(path.join(vault, `${IDS.deprecated}.md`), 'utf8')
    expect(deprecated).toContain('status: deprecated\n')
  })

  it("adds the user's confirmation as OKF verified and leaves every other byte", async () => {
    const { vault, provider } = await vaultComb()
    const file = path.join(vault, `${IDS.kept}.md`)
    const before = await readFile(file, 'utf8')
    const [kept] = (await Effect.runPromise(provider.list({ scope: PERSONAL_NOTES }))).notes
    if (!kept) throw new Error('The vault note was not read')

    await Effect.runPromise(
      provider.save({ scope: PERSONAL_NOTES, note: { ...kept, confirmedByUserAt: NOW } }),
    )

    const confirmed = await readFile(file, 'utf8')
    const verified = /verified:\n {2}by: human:user\n {2}at: [^\n]+\n/u
    expect(confirmed.replace(verified, '')).toBe(before)
    expect(parse(confirmed.split('---\n')[1] ?? '')).toMatchObject({
      verified: { by: 'human:user', at: new Date(NOW).toISOString() },
    })
    const [reread] = (await Effect.runPromise(provider.list({ scope: PERSONAL_NOTES }))).notes
    expect(reread?.confirmedByUserAt).toBe(NOW)
  })

  it("keeps another actor's verified, and drops only the user's when a note is unconfirmed", async () => {
    const { vault, provider } = await vaultComb()
    const agentVerified = 'verified:\n  by: agent:reviewer\n  at: 2026-11-02T09:00:00Z'
    await writeFile(path.join(vault, `${IDS.kept}.md`), noteFile(IDS.kept, agentVerified))
    const [kept] = (await Effect.runPromise(provider.list({ scope: PERSONAL_NOTES }))).notes
    if (!kept) throw new Error('The vault note was not read')
    expect(kept.confirmedByUserAt).toBeUndefined()

    await Effect.runPromise(
      provider.save({ scope: PERSONAL_NOTES, note: { ...kept, load: 'on-demand' } }),
    )
    expect(await readFile(path.join(vault, `${IDS.kept}.md`), 'utf8')).toContain(agentVerified)

    await Effect.runPromise(
      provider.save({ scope: PERSONAL_NOTES, note: { ...kept, confirmedByUserAt: NOW } }),
    )
    await Effect.runPromise(provider.save({ scope: PERSONAL_NOTES, note: kept }))
    expect(await readFile(path.join(vault, `${IDS.kept}.md`), 'utf8')).not.toContain('verified:')
  })

  it('never follows a link out of the vault, nor touches what it does not own', async () => {
    const { vault, outside, provider } = await vaultComb()
    await Effect.runPromise(provider.save({ scope: PERSONAL_NOTES, note: testNote() }))
    await Effect.runPromise(provider.delete({ scope: PERSONAL_NOTES, ids: [IDS.escaping] }))

    expect(await readFile(path.join(outside, `${IDS.escaping}.md`), 'utf8')).toContain('x-b: 2')
    expect(await readFile(path.join(vault, 'Recipes.md'), 'utf8')).toContain('type: Recipe')
    const index = await readFile(path.join(vault, 'index.md'), 'utf8')
    expect(index).not.toContain(IDS.escaping)
    expect(index).not.toContain(IDS.deprecated)
    expect(index).toContain(IDS.kept)
    expect(await okfFindings(vault)).toEqual([
      expect.stringContaining(`${IDS.duplicate}.md: E002/E007`),
    ])
  })
})
