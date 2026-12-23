import '../../install-node-platform-services'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import {
  DEFAULT_PARALLEL_WAGGLE_DEFAULTS,
  MAX_LINEUPS_PER_FILE,
} from '@shared/constants/parallel-waggle'
import { LineupId, SupportedModelId } from '@shared/types/brand'
import type { LineupInput } from '@shared/types/parallel-waggle'
import * as Effect from 'effect/Effect'
import { beforeEach, describe, expect, it } from 'vitest'
import {
  ParallelWaggleSettingsRepository,
  type ParallelWaggleSettingsRepositoryShape,
} from '../../ports/parallel-waggle-settings-repository'
import { temporaryTestDirectory } from '../../test-support/temporary-test-directory'
import { SettingsParallelWaggleRepositoryLive } from '../settings-parallel-waggle-repository'

function run<A>(use: (repository: ParallelWaggleSettingsRepositoryShape) => Effect.Effect<A>) {
  return Effect.runPromise(
    Effect.gen(function* () {
      return yield* use(yield* ParallelWaggleSettingsRepository)
    }).pipe(Effect.provide(SettingsParallelWaggleRepositoryLive)),
  )
}

function lineup(name: string, attempts = 2) {
  return {
    name,
    models: [
      { model: SupportedModelId('anthropic/claude-test'), thinkingLevel: 'high', attempts },
      { model: SupportedModelId('openai/gpt-test'), thinkingLevel: 'low', attempts: 1 },
    ],
  } satisfies LineupInput
}

const userFile = () => path.join(os.homedir(), '.openwaggle', 'waggle.json')

beforeEach(async () => {
  await fs.rm(path.join(os.homedir(), '.openwaggle'), { recursive: true, force: true })
  await fs.rm(path.join(os.homedir(), '.pi'), { recursive: true, force: true })
})

describe('SettingsParallelWaggleRepositoryLive: data it does not understand', () => {
  const broken = { id: 'broken', name: '', models: [] }
  const fromNewerVersion = { id: 'newer', name: 'Newer', kind: 'ensemble', members: [1, 2] }
  const projectFile = (project: string) => path.join(project, '.openwaggle', 'waggle.json')

  /** A string is the file's text as it is; anything else is the content of its `parallel` section. */
  async function writeUserFile(content: unknown) {
    await fs.mkdir(path.dirname(userFile()), { recursive: true })
    await fs.writeFile(
      userFile(),
      typeof content === 'string' ? content : JSON.stringify({ parallel: content }),
    )
  }

  async function readFile() {
    const parsed: unknown = JSON.parse(await fs.readFile(userFile(), 'utf8'))
    return parsed
  }

  async function readUserFile() {
    const file = await readFile()
    return typeof file === 'object' && file !== null && 'parallel' in file ? file.parallel : null
  }

  it('keeps the sequential section and every other key of the file through every kind of write', async () => {
    const sequential = { presets: [{ id: 'mine' }], hiddenBuiltInPresetIds: ['debate'], extra: 1 }
    await fs.mkdir(path.dirname(userFile()), { recursive: true })
    await fs.writeFile(
      userFile(),
      JSON.stringify({ $comment: 'hi', sequential, parallel: { lineups: [] }, tail: [1] }),
    )

    const saved = await run((repository) => repository.saveLineup(lineup('One')))
    await run((repository) => repository.setDefaults(DEFAULT_PARALLEL_WAGGLE_DEFAULTS))
    await run((repository) => repository.setDefaultLineup(saved.id))
    await run((repository) => repository.deleteLineup(saved.id))

    const file = await readFile()
    expect(file).toEqual({
      $comment: 'hi',
      sequential,
      parallel: {
        lineups: [],
        defaults: DEFAULT_PARALLEL_WAGGLE_DEFAULTS,
        defaultLineup: saved.id,
      },
      tail: [1],
    })
    expect(Object.keys(file ?? {})).toEqual(['$comment', 'sequential', 'parallel', 'tail'])
  })

  it('refuses a parallel section that is not an object, and leaves the file as it is', async () => {
    const text = '{"parallel":[1],"sequential":{"presets":[]}}'
    await writeUserFile(text)

    await expect(run((repository) => repository.saveLineup(lineup('Lost')))).rejects.toThrow(
      /not an object/u,
    )
    await expect(
      run((repository) => repository.setDefaults(DEFAULT_PARALLEL_WAGGLE_DEFAULTS)),
    ).rejects.toThrow(/not an object/u)
    await expect(run((repository) => repository.listLineups())).resolves.toEqual([])
    await expect(fs.readFile(userFile(), 'utf8')).resolves.toBe(text)
  })

  it('keeps a Lineup it cannot decode, in its place, through a save and a delete', async () => {
    const good = await run((repository) => repository.saveLineup(lineup('Good')))
    await writeUserFile({ lineups: [broken, good, fromNewerVersion] })

    const added = await run((repository) => repository.saveLineup(lineup('Added')))
    await expect(readUserFile()).resolves.toEqual({
      lineups: [broken, good, fromNewerVersion, added],
    })

    await run((repository) => repository.deleteLineup(good.id))
    await expect(readUserFile()).resolves.toEqual({
      lineups: [broken, fromNewerVersion, added],
    })
    await expect(run((repository) => repository.listLineups())).resolves.toEqual([added])
  })

  it('replaces a Lineup in place and keeps the entries around it', async () => {
    const first = await run((repository) => repository.saveLineup(lineup('First')))
    const second = await run((repository) => repository.saveLineup(lineup('Second')))
    await writeUserFile({ lineups: [first, broken, second] })

    const renamed = await run((repository) =>
      repository.saveLineup({ ...lineup('First, renamed'), id: first.id }),
    )

    await expect(readUserFile()).resolves.toEqual({ lineups: [renamed, broken, second] })
  })

  it('keeps unknown top-level keys, in their place, through every kind of write', async () => {
    await writeUserFile({ version: 3, lineups: [], theme: { accent: 'teal' }, notes: null })

    const saved = await run((repository) => repository.saveLineup(lineup('One')))
    await run((repository) => repository.setDefaults(DEFAULT_PARALLEL_WAGGLE_DEFAULTS))
    await run((repository) => repository.deleteLineup(saved.id))

    const file = await readUserFile()
    expect(file).toEqual({
      version: 3,
      lineups: [],
      theme: { accent: 'teal' },
      notes: null,
      defaults: DEFAULT_PARALLEL_WAGGLE_DEFAULTS,
    })
    expect(Object.keys(file ?? {})).toEqual(['version', 'lineups', 'theme', 'notes', 'defaults'])
  })

  it('keeps defaults it cannot decode through a save and a delete, and setDefaults replaces them', async () => {
    const invalid = { workspace: 'cloud', extra: [1, 2, 3] }
    await writeUserFile({ lineups: [], defaults: invalid })

    const saved = await run((repository) => repository.saveLineup(lineup('One')))
    await expect(readUserFile()).resolves.toEqual({ lineups: [saved], defaults: invalid })
    await run((repository) => repository.deleteLineup(saved.id))
    await expect(readUserFile()).resolves.toEqual({ lineups: [], defaults: invalid })

    const chosen = { ...DEFAULT_PARALLEL_WAGGLE_DEFAULTS, autoFuse: false } as const
    await run((repository) => repository.setDefaults(chosen))
    await expect(readUserFile()).resolves.toEqual({ lineups: [], defaults: chosen })
  })

  it('keeps the unknown keys and defaults of a project file through a save and a delete', async () => {
    const project = await temporaryTestDirectory('parallel-waggle-preserve-project-')
    await fs.mkdir(path.dirname(projectFile(project)), { recursive: true })
    await fs.writeFile(
      projectFile(project),
      JSON.stringify({
        team: 'blue',
        parallel: { lineups: [broken], defaults: { anything: true } },
      }),
    )

    const saved = await run((repository) => repository.saveLineup(lineup('Project'), project))
    await run((repository) => repository.deleteLineup(saved.id, project))

    expect(JSON.parse(await fs.readFile(projectFile(project), 'utf8'))).toEqual({
      team: 'blue',
      parallel: { lineups: [broken], defaults: { anything: true } },
    })
  })

  it('keeps the entries past the cap, counts them, and still saves over a Lineup', async () => {
    const stored = await run((repository) => repository.saveLineup(lineup('Stored')))
    const entries = [
      stored,
      ...Array.from({ length: MAX_LINEUPS_PER_FILE + 4 }, (_, index) => ({ id: `extra-${index}` })),
    ]
    await writeUserFile({ lineups: entries })

    await expect(
      run((repository) => repository.saveLineup(lineup('One too many'))),
    ).rejects.toThrow(/Delete a Lineup first/u)
    const replaced = await run((repository) =>
      repository.saveLineup({ ...lineup('Stored, renamed'), id: stored.id }),
    )
    // A Lineup that cannot be read has no id to delete it by, so it stays.
    await run((repository) => repository.deleteLineup(LineupId('extra-0')))

    expect(await readUserFile()).toEqual({ lineups: [replaced, ...entries.slice(1)] })
    await expect(run((repository) => repository.listLineups())).resolves.toEqual([replaced])
  })

  it('fills the file up to the cap with decoded Lineups, then refuses one more', async () => {
    const stored = await run((repository) => repository.saveLineup(lineup('Stored')))
    await writeUserFile({
      lineups: Array.from({ length: MAX_LINEUPS_PER_FILE - 1 }, (_, index) => ({
        ...stored,
        id: `copy-${index}`,
      })),
    })

    await run((repository) => repository.saveLineup(lineup('Last one')))
    await expect(run((repository) => repository.saveLineup(lineup('Too many')))).rejects.toThrow(
      /Delete a Lineup first/u,
    )
  })

  it.each([
    ['not JSON', '{ nope'],
    ['an array', '[{"lineups":[]}]'],
    ['a string', '"lineups"'],
    ['null', 'null'],
  ])(
    'refuses every write to a file that is %s, and leaves it byte for byte',
    async (_name, text) => {
      await writeUserFile(text)
      const project = await temporaryTestDirectory('parallel-waggle-refuse-project-')
      await fs.mkdir(path.dirname(projectFile(project)), { recursive: true })
      await fs.writeFile(projectFile(project), text)

      await expect(run((repository) => repository.saveLineup(lineup('Lost')))).rejects.toThrow()
      await expect(
        run((repository) => repository.saveLineup(lineup('Lost'), project)),
      ).rejects.toThrow()
      await expect(run((repository) => repository.deleteLineup(LineupId('any')))).rejects.toThrow()
      await expect(
        run((repository) => repository.setDefaults(DEFAULT_PARALLEL_WAGGLE_DEFAULTS)),
      ).rejects.toThrow()

      await expect(fs.readFile(userFile(), 'utf8')).resolves.toBe(text)
      await expect(fs.readFile(projectFile(project), 'utf8')).resolves.toBe(text)
      await expect(fs.readdir(path.dirname(userFile()))).resolves.toEqual(['waggle.json'])
    },
  )

  it('refuses to write over lineups that is not a list, and leaves the file as it is', async () => {
    const text = '{"parallel":{"lineups":{"id":"x"},"keep":1}}'
    await writeUserFile(text)

    await expect(run((repository) => repository.saveLineup(lineup('Lost')))).rejects.toThrow(
      /not a list/u,
    )
    await expect(fs.readFile(userFile(), 'utf8')).resolves.toBe(text)
  })

  it('names the file in the error, so the person knows what to fix', async () => {
    await writeUserFile('[]')

    await expect(run((repository) => repository.saveLineup(lineup('Lost')))).rejects.toThrow(
      /waggle\.json/u,
    )
  })

  it('reads a bad file as empty, falls back to the starting defaults, and writes nothing', async () => {
    for (const text of [
      '{ nope',
      '[]',
      '{"parallel":{"lineups":"x","defaults":5}}',
      '{"parallel":5}',
    ]) {
      await writeUserFile(text)

      await expect(run((repository) => repository.listLineups())).resolves.toEqual([])
      await expect(run((repository) => repository.getDefaults())).resolves.toEqual(
        DEFAULT_PARALLEL_WAGGLE_DEFAULTS,
      )
      await expect(fs.readFile(userFile(), 'utf8')).resolves.toBe(text)
      await expect(fs.readdir(path.dirname(userFile()))).resolves.toEqual(['waggle.json'])
    }
  })
})
