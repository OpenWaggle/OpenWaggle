import '../../install-node-platform-services'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { DEFAULT_PARALLEL_WAGGLE_DEFAULTS } from '@shared/constants/parallel-waggle'
import { LineupId, SupportedModelId } from '@shared/types/brand'
import type { LineupInput, ParallelWaggleDefaults } from '@shared/types/parallel-waggle'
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
const piUserFile = () => path.join(os.homedir(), '.pi', 'agent', 'waggle.json')
const projectFile = (project: string) => path.join(project, '.openwaggle', 'waggle.json')

async function writeJson(file: string, content: unknown) {
  await fs.mkdir(path.dirname(file), { recursive: true })
  await fs.writeFile(file, JSON.stringify(content))
}

async function readJson(file: string) {
  const parsed: unknown = JSON.parse(await fs.readFile(file, 'utf8'))
  return parsed
}

// The test file's home folder is shared by its tests, so each starts with no settings.
beforeEach(async () => {
  await fs.rm(path.join(os.homedir(), '.openwaggle'), { recursive: true, force: true })
  await fs.rm(path.join(os.homedir(), '.pi'), { recursive: true, force: true })
})

describe('SettingsParallelWaggleRepositoryLive: Lineups', () => {
  it('lists nothing before the first save, and creates no file by reading', async () => {
    await expect(run((repository) => repository.listLineups())).resolves.toEqual([])
    await expect(fs.access(userFile())).rejects.toThrow()
  })

  it('saves a Lineup with an id and timestamps in the user file, and lists it', async () => {
    const saved = await run((repository) => repository.saveLineup(lineup('  Reviewers  ')))

    expect(saved).toMatchObject({
      id: expect.stringMatching(/^[0-9a-f-]{36}$/u),
      name: 'Reviewers',
      createdAt: expect.any(Number),
      updatedAt: saved.createdAt,
    })
    const file = JSON.parse(await fs.readFile(userFile(), 'utf8'))
    expect(file).toEqual({ parallel: { lineups: [saved] } })
    await expect(run((repository) => repository.listLineups(null))).resolves.toEqual([saved])
  })

  it('replaces a Lineup saved under the same id and keeps when it was created', async () => {
    const first = await run((repository) => repository.saveLineup(lineup('Reviewers')))
    await new Promise((resolve) => setTimeout(resolve, 5))

    const second = await run((repository) =>
      repository.saveLineup({ ...lineup('Reviewers, renamed', 3), id: first.id }),
    )

    expect(second).toMatchObject({
      id: first.id,
      name: 'Reviewers, renamed',
      createdAt: first.createdAt,
    })
    expect(second.updatedAt).toBeGreaterThan(first.updatedAt)
    await expect(run((repository) => repository.listLineups())).resolves.toEqual([second])
  })

  it('keeps every Lineup of two saves made at once', async () => {
    await Promise.all([
      run((repository) => repository.saveLineup(lineup('One'))),
      run((repository) => repository.saveLineup(lineup('Two'))),
      run((repository) => repository.saveLineup(lineup('Three'))),
    ])

    const names = (await run((repository) => repository.listLineups())).map((entry) => entry.name)
    expect(names.toSorted()).toEqual(['One', 'Three', 'Two'])
  })

  it('deletes a Lineup, and deleting one that is not there changes nothing', async () => {
    const kept = await run((repository) => repository.saveLineup(lineup('Keep')))
    const removed = await run((repository) => repository.saveLineup(lineup('Remove')))

    await run((repository) => repository.deleteLineup(removed.id))
    await run((repository) => repository.deleteLineup(LineupId('missing')))

    await expect(run((repository) => repository.listLineups())).resolves.toEqual([kept])
  })

  it("keeps a project's Lineups in the project, and a project's wins on one id", async () => {
    const project = await temporaryTestDirectory('parallel-waggle-project-')
    const shared = await run((repository) => repository.saveLineup(lineup('User copy')))
    const mine = await run((repository) => repository.saveLineup(lineup('Only mine')))

    const overriding = await run((repository) =>
      repository.saveLineup({ ...lineup('Project copy'), id: shared.id }, project),
    )

    await expect(readJson(projectFile(project))).resolves.toEqual({
      parallel: { lineups: [overriding] },
    })
    await expect(run((repository) => repository.listLineups())).resolves.toEqual([shared, mine])
    await expect(run((repository) => repository.listLineups(project))).resolves.toEqual([
      mine,
      overriding,
    ])

    await run((repository) => repository.deleteLineup(shared.id, project))
    await expect(run((repository) => repository.listLineups(project))).resolves.toEqual([
      shared,
      mine,
    ])
  })

  it('skips a stored Lineup it cannot read, and reads the others', async () => {
    const good = await run((repository) => repository.saveLineup(lineup('Good')))
    const file = JSON.parse(await fs.readFile(userFile(), 'utf8'))
    file.parallel.lineups.push({ id: 'broken', name: '', models: [] }, 'not a lineup')
    await fs.writeFile(userFile(), JSON.stringify(file))

    await expect(run((repository) => repository.listLineups())).resolves.toEqual([good])
  })

  it('lists nothing from a file that is not JSON, and refuses to overwrite it', async () => {
    await fs.mkdir(path.dirname(userFile()), { recursive: true })
    await fs.writeFile(userFile(), '{ nope')

    await expect(run((repository) => repository.listLineups())).resolves.toEqual([])
    await expect(run((repository) => repository.saveLineup(lineup('Lost')))).rejects.toThrow()
    await expect(fs.readFile(userFile(), 'utf8')).resolves.toBe('{ nope')
  })

  it('leaves no temporary file behind', async () => {
    await run((repository) => repository.saveLineup(lineup('Tidy')))

    await expect(fs.readdir(path.dirname(userFile()))).resolves.toEqual(['waggle.json'])
  })
})

describe('SettingsParallelWaggleRepositoryLive: defaults', () => {
  const chosen = {
    workspace: 'shared-folder',
    autoFuse: true,
    fusionModel: SupportedModelId('anthropic/claude-test'),
    fusionThinkingLevel: 'high',
  } satisfies ParallelWaggleDefaults

  it('reads the starting defaults until the person changes them', async () => {
    await expect(run((repository) => repository.getDefaults())).resolves.toEqual(
      DEFAULT_PARALLEL_WAGGLE_DEFAULTS,
    )
  })

  it('stores the defaults beside the Lineups, and each write keeps the other', async () => {
    const saved = await run((repository) => repository.saveLineup(lineup('Reviewers')))
    await expect(run((repository) => repository.setDefaults(chosen))).resolves.toEqual(chosen)

    await expect(run((repository) => repository.getDefaults())).resolves.toEqual(chosen)
    await expect(run((repository) => repository.listLineups())).resolves.toEqual([saved])
    const another = await run((repository) => repository.saveLineup(lineup('More')))
    expect(JSON.parse(await fs.readFile(userFile(), 'utf8'))).toEqual({
      parallel: { lineups: [saved, another], defaults: chosen },
    })
  })

  it('falls back to the starting defaults when the stored ones cannot be read', async () => {
    await fs.mkdir(path.dirname(userFile()), { recursive: true })
    await fs.writeFile(
      userFile(),
      JSON.stringify({ parallel: { lineups: [], defaults: { workspace: 'cloud' } } }),
    )

    await expect(run((repository) => repository.getDefaults())).resolves.toEqual(
      DEFAULT_PARALLEL_WAGGLE_DEFAULTS,
    )
  })

  it('keeps the defaults of a project file as they are, and never reads them', async () => {
    const project = await temporaryTestDirectory('parallel-waggle-defaults-project-')
    await writeJson(projectFile(project), { parallel: { lineups: [], defaults: chosen } })

    const saved = await run((repository) => repository.saveLineup(lineup('Project one'), project))

    await expect(readJson(projectFile(project))).resolves.toEqual({
      parallel: { lineups: [saved], defaults: chosen },
    })
    await expect(run((repository) => repository.getDefaults())).resolves.toEqual(
      DEFAULT_PARALLEL_WAGGLE_DEFAULTS,
    )
  })

  it("reads Pi's file when OpenWaggle's has none, and OpenWaggle's over it", async () => {
    const piChoice = { ...chosen, workspace: 'separate-worktrees', autoFuse: false } as const
    await writeJson(piUserFile(), { parallel: { defaults: piChoice } })
    await expect(run((repository) => repository.getDefaults())).resolves.toEqual(piChoice)

    await run((repository) => repository.setDefaults(chosen))

    await expect(run((repository) => repository.getDefaults())).resolves.toEqual(chosen)
    await expect(readJson(piUserFile())).resolves.toEqual({ parallel: { defaults: piChoice } })
  })
})
