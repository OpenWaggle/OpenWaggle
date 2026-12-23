import '../../install-node-platform-services'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { DEFAULT_PARALLEL_WAGGLE_DEFAULTS } from '@shared/constants/parallel-waggle'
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

function lineup(name: string) {
  return {
    name,
    models: [
      { model: SupportedModelId('anthropic/claude-test'), thinkingLevel: 'high', attempts: 2 },
      { model: SupportedModelId('openai/gpt-test'), thinkingLevel: 'low', attempts: 1 },
    ],
  } satisfies LineupInput
}

const stored = (id: string, name: string, updatedAt = 1) => ({
  ...lineup(name),
  id,
  createdAt: 1,
  updatedAt,
})

const agentDir = () => path.join(os.homedir(), '.pi', 'agent')
const legacyUserFile = () => path.join(agentDir(), 'parallel-waggle.json')
const legacyProjectFile = (project: string) => path.join(project, '.pi', 'parallel-waggle.json')
const piUserFile = () => path.join(agentDir(), 'waggle.json')
const userFile = () => path.join(os.homedir(), '.openwaggle', 'waggle.json')
const projectFile = (project: string) => path.join(project, '.openwaggle', 'waggle.json')

async function writeJson(file: string, content: unknown) {
  await fs.mkdir(path.dirname(file), { recursive: true })
  await fs.writeFile(file, JSON.stringify(content))
}

async function readJson(file: string) {
  const parsed: unknown = JSON.parse(await fs.readFile(file, 'utf8'))
  return parsed
}

const names = async (project?: string) =>
  (await run((repository) => repository.listLineups(project))).map((entry) => entry.name)

const defaultsWith = (autoFuse: boolean) => ({
  ...DEFAULT_PARALLEL_WAGGLE_DEFAULTS,
  autoFuse,
  fusionModel: SupportedModelId('anthropic/claude-test'),
})

beforeEach(async () => {
  await fs.rm(path.join(os.homedir(), '.openwaggle'), { recursive: true, force: true })
  await fs.rm(path.join(os.homedir(), '.pi'), { recursive: true, force: true })
})

describe('SettingsParallelWaggleRepositoryLive: the legacy parallel-waggle.json (ADR 0103)', () => {
  it("lists a release before the change's Lineups in the user's and the project's file, below every waggle.json", async () => {
    const project = await temporaryTestDirectory('parallel-waggle-legacy-lineups-')
    await writeJson(legacyUserFile(), {
      lineups: [stored('a', 'Legacy user'), stored('b', 'Legacy user, replaced by Pi')],
    })
    await writeJson(legacyProjectFile(project), {
      lineups: [stored('c', 'Legacy project'), stored('d', 'Legacy project, replaced')],
    })
    await writeJson(piUserFile(), { parallel: { lineups: [stored('b', 'Pi user over legacy')] } })
    await writeJson(projectFile(project), {
      parallel: { lineups: [stored('d', 'OpenWaggle project over legacy')] },
    })

    await expect(names()).resolves.toEqual(['Legacy user', 'Pi user over legacy'])
    await expect(names(project)).resolves.toEqual([
      'Legacy user',
      'Pi user over legacy',
      'Legacy project',
      'OpenWaggle project over legacy',
    ])
  })

  it('reads the Running and fusing defaults of the user file, below the two waggle.json files', async () => {
    await writeJson(legacyUserFile(), { lineups: [], defaults: defaultsWith(true) })
    await expect(run((repository) => repository.getDefaults())).resolves.toEqual(defaultsWith(true))

    await writeJson(piUserFile(), { parallel: { defaults: DEFAULT_PARALLEL_WAGGLE_DEFAULTS } })
    await expect(run((repository) => repository.getDefaults())).resolves.toEqual(
      DEFAULT_PARALLEL_WAGGLE_DEFAULTS,
    )
  })

  it("never takes defaults or a default Lineup from a project's legacy file", async () => {
    const project = await temporaryTestDirectory('parallel-waggle-legacy-project-defaults-')
    await writeJson(legacyProjectFile(project), {
      lineups: [stored('a', 'Legacy project')],
      defaults: defaultsWith(true),
      defaultLineup: 'a',
    })
    await writeJson(legacyUserFile(), { lineups: [stored('b', 'Legacy user')], defaultLineup: 'b' })

    await expect(run((repository) => repository.getDefaults())).resolves.toEqual(
      DEFAULT_PARALLEL_WAGGLE_DEFAULTS,
    )
    // The legacy file never had a default Lineup, so a key by that name is not one.
    await expect(run((repository) => repository.getDefaultLineup(project))).resolves.toBeNull()
  })

  it('never writes the legacy file, or a Pi file, whatever the app saves, deletes or sets', async () => {
    await writeJson(legacyUserFile(), {
      lineups: [stored('old', 'Old')],
      defaults: defaultsWith(true),
    })
    await writeJson(piUserFile(), { parallel: { lineups: [] } })
    const before = await Promise.all(
      [legacyUserFile(), piUserFile()].map((f) => fs.readFile(f, 'utf8')),
    )

    await run((repository) => repository.saveLineup(lineup('New')))
    await run((repository) => repository.saveLineup({ ...lineup('Edited'), id: LineupId('old') }))
    await run((repository) => repository.setDefaults(defaultsWith(false)))
    await run((repository) => repository.deleteLineup(LineupId('old')))

    const after = await Promise.all(
      [legacyUserFile(), piUserFile()].map((f) => fs.readFile(f, 'utf8')),
    )
    expect(after).toEqual(before)
    // readdir order is the file system's: sort so the test holds on Linux as on macOS.
    expect((await fs.readdir(agentDir())).toSorted()).toEqual([
      'parallel-waggle.json',
      'waggle.json',
    ])
  })

  it('deletes a Lineup only the legacy file holds, with a record, and shows a newer one of that id', async () => {
    await writeJson(legacyUserFile(), {
      lineups: [stored('old', 'Old', 5), stored('keep', 'Keep')],
    })
    const before = await fs.readFile(legacyUserFile(), 'utf8')

    await run((repository) => repository.deleteLineup(LineupId('old')))

    await expect(names()).resolves.toEqual(['Keep'])
    await expect(readJson(userFile())).resolves.toEqual({
      parallel: { lineups: [], removedLineups: [{ id: 'old', fingerprint: 5 }] },
    })
    await expect(fs.readFile(legacyUserFile(), 'utf8')).resolves.toBe(before)

    // Re-created under the same id with another updatedAt, it is a new Lineup and shows.
    await writeJson(legacyUserFile(), { lineups: [stored('old', 'Old again', 6)] })
    await expect(names()).resolves.toEqual(['Old again'])
  })

  it("records the Pi file's Lineup, not the legacy one it replaced, so neither shows after a delete", async () => {
    await writeJson(legacyUserFile(), { lineups: [stored('x', 'Legacy x', 1)] })
    await writeJson(piUserFile(), { parallel: { lineups: [stored('x', 'Pi x', 2)] } })

    await run((repository) => repository.deleteLineup(LineupId('x')))

    await expect(names()).resolves.toEqual([])
  })

  it('still lists the other files when the legacy file is not JSON or not an object', async () => {
    await writeJson(piUserFile(), { parallel: { lineups: [stored('ok', 'Fine')] } })
    for (const content of ['{ nope', '[1]']) {
      await fs.writeFile(legacyUserFile(), content, 'utf8')

      await expect(names()).resolves.toEqual(['Fine'])
      await expect(run((repository) => repository.getDefaults())).resolves.toEqual(
        DEFAULT_PARALLEL_WAGGLE_DEFAULTS,
      )
    }
  })
})
