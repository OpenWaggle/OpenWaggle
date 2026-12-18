import { readdir, rm, utimes } from 'node:fs/promises'
import path from 'node:path'
import * as Effect from 'effect/Effect'
import { describe, expect, it } from 'vitest'
import { PERSONAL_NOTES } from '../../../domain/memory/note'
import { withSearchResultScrubbing } from '../../../application/memory/secret-scrubbing-memory-provider'
import type { SessionEmbeddingModel } from '../../multilingual-e5-session-embedding-model'
import { agentNote, testVault } from './vault-test-support'

const LONG_PAGE = [
  '# Home',
  '',
  'The flat has two bedrooms and a balcony facing the river.',
  '',
  '## Taxes',
  '',
  'The 2026 tax spreadsheet lives in Documents/Finance. Ask the accountant before March.',
  '',
  '## Garden',
  '',
  'Water the tomatoes twice a week in summer.',
].join('\n')

describe('vault word search (#622 decision 24)', () => {
  it('returns each page by its title with the passage that matched and a score, best first', async () => {
    const vault = await testVault()
    await vault.write('Home.md', LONG_PAGE)
    await vault.write('Tax spreadsheet.md', 'Where the spreadsheet is.')
    await vault.write('Garden.md', 'Roses.')

    const results = await vault.search('tax spreadsheet')

    expect(results.map((result) => result.note.text)).toEqual(['Tax spreadsheet', 'Home'])
    expect(results[1]?.passage).toBe(
      '## Taxes\n\nThe 2026 tax spreadsheet lives in Documents/Finance. Ask the accountant before March.',
    )
    expect(results[0]?.score).toBeGreaterThan(results[1]?.score ?? Infinity)
  })

  it('ranks pages with every word before pages with some, and matches word starts', async () => {
    const vault = await testVault()
    await vault.write('Hotel.md', 'Hotel, hotel, hotel.')
    for (const day of ['Monday', 'Tuesday', 'Wednesday', 'Thursday']) {
      await vault.write(`${day}.md`, `Lisbon flights on ${day}.`)
    }
    await vault.write(
      'Week.md',
      'We take morning flights to Lisbon, stay at a small hotel near the old town, and walk by the river for hours every day.',
    )

    const results = await vault.search('lisbon flight hotel')

    expect(results.map((result) => result.note.text).slice(0, 2)).toEqual(['Week', 'Hotel'])
  })

  it("finds the agent's own pages by their note, with no passage", async () => {
    const vault = await testVault()
    const note = agentNote({ text: 'The passport is in the safe.', load: 'on-demand' })
    await vault.save(note)

    const [found] = await vault.search('passport')

    expect(found).toEqual({ note, score: expect.any(Number) })
  })

  it('follows the vault as pages change, keeping its index outside the vault', async () => {
    const vault = await testVault()
    await vault.write('Car.md', 'The car is blue.')
    expect((await vault.search('blue')).map((result) => result.note.text)).toEqual(['Car'])

    await vault.write('Car.md', 'The car is now green.')
    await utimes(path.join(vault.vault, 'Car.md'), new Date(), new Date(Date.now() + 5000))
    expect(await vault.search('blue')).toEqual([])
    expect((await vault.search('green')).map((result) => result.note.text)).toEqual(['Car'])

    vault.setSettings({ excludedFolders: ['Private'] })
    await vault.write('Private/Bank.md', 'green card')
    expect((await vault.search('green')).map((result) => result.note.text)).toEqual(['Car'])

    await rm(path.join(vault.vault, 'Car.md'))
    expect(await vault.search('green')).toEqual([])
    expect(await vault.files()).toEqual(['Private/Bank.md'])
    expect((await readdir(vault.dataFolder)).some((name) => name.endsWith('.sqlite'))).toBe(true)
  })

  it('leaves out an expired agent page', async () => {
    const vault = await testVault()
    await vault.save(agentNote({ text: 'Away in Lisbon.', expiresAt: Date.UTC(2026, 0, 1) }))

    expect(await vault.search('Lisbon')).toEqual([])
  })
})

/** A model that places words with the same meaning, by a small thesaurus, at the same point. */
function thesaurusModel(state: { ready: boolean }) {
  const MEANINGS = [
    ['car', 'automobile', 'vehicle'],
    ['dog', 'puppy', 'hound'],
    ['money', 'cash', 'salary'],
  ]
  const embed = (text: string) => {
    const words = text.toLowerCase().match(/\p{L}+/gu) ?? []
    return Float32Array.from(
      MEANINGS,
      (group) => words.filter((word) => group.includes(word)).length + 0.01,
    )
  }
  const model: SessionEmbeddingModel = {
    metadata: { id: 'thesaurus', revision: '1', dimensions: MEANINGS.length, dtype: 'f32' },
    embedQueries: (texts) => Promise.resolve(texts.map(embed)),
    embedPassages: (texts) => Promise.resolve(texts.map(embed)),
    availability: () => Promise.resolve(state.ready ? { state: 'ready' } : { state: 'missing' }),
  }
  return model
}

/** Lines of a private key; a `/` every 16 characters keeps each run short of a random token. */
const KEY_LINES = Array.from({ length: 26 }, (_, line) =>
  Array.from({ length: 4 }, (_, part) =>
    `K${String(line)}e${String(part)}yMaTeRiAl9x`.slice(0, 15),
  ).join('/'),
)
const KEY_LINE_TAIL = KEY_LINES.at(-1) ?? ''
/* Joined at run time so secret scanners never see a whole one in the source. */
const TOKEN = ['sk-', 'Ab3dE6gH9jK2mN5pQ8sT1v', 'W4yZ7bC0eF3hJ6kL9n'].join('')
/** Characters with no space before the token, so the passage is cut inside it. */
const BLOB_BEFORE_TOKEN = 1187

describe('secrets in passages', () => {
  // PR #650 review: passages were cut before scrubbing, so a key's second half reached the agent.
  it.each([
    [
      'a private key split across passages',
      `Server access\n-----BEGIN PRIVATE KEY-----\n${KEY_LINES.join('\n')}\n-----END PRIVATE KEY-----\nbicycle`,
      KEY_LINE_TAIL,
    ],
    [
      'a long token cut in two',
      `${'ab,'.repeat(BLOB_BEFORE_TOKEN / 3).slice(0, BLOB_BEFORE_TOKEN - 1)},${TOKEN} bicycle`,
      TOKEN.slice(-20),
    ],
  ])('finds none of %s', async (_case, page, secretPart) => {
    const vault = await testVault()
    await vault.write('Server.md', page)
    const provider = withSearchResultScrubbing(vault.provider)

    const { results } = await Effect.runPromise(
      provider.search({ scope: PERSONAL_NOTES, query: 'bicycle' }),
    )

    expect(results.map((result) => result.passage)).toEqual([expect.stringContaining('bicycle')])
    expect(results[0]?.passage).not.toContain(secretPart)
  })
})

describe('vault meaning search', () => {
  it('gives word results at once, and joins meaning results once the model is there and the vault indexed', async () => {
    const state = { ready: false }
    const vault = await testVault({ model: thesaurusModel(state) })
    await vault.write('Garage.md', 'My automobile needs new tyres.')
    await vault.write('Pets.md', 'The puppy sleeps all day.')
    await vault.write('Car wash.md', 'The car wash opens at nine.')

    expect((await vault.search('car')).map((result) => result.note.text)).toEqual(['Car wash'])
    await vault.indexes.settled()
    expect((await vault.search('car')).map((result) => result.note.text)).toEqual(['Car wash'])

    state.ready = true
    await vault.search('car')
    await vault.indexes.settled()
    const results = await vault.search('car', undefined, 2)

    expect(results.map((result) => result.note.text)).toEqual(['Car wash', 'Garage'])
    expect(results[1]?.passage).toBe('My automobile needs new tyres.')
  })
})
