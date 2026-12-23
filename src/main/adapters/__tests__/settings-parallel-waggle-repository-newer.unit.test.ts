import '../../install-node-platform-services'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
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

function lineup(name: string, id: string, createdAt: number, updatedAt: number) {
  return {
    id,
    name,
    models: [
      { model: SupportedModelId('anthropic/claude-test'), thinkingLevel: 'high', attempts: 2 },
      { model: SupportedModelId('openai/gpt-test'), thinkingLevel: 'low', attempts: 1 },
    ] satisfies LineupInput['models'],
    createdAt,
    updatedAt,
  }
}

const userFile = () => path.join(os.homedir(), '.openwaggle', 'waggle.json')
const piUserFile = () => path.join(os.homedir(), '.pi', 'agent', 'waggle.json')
const legacyUserFile = () => path.join(os.homedir(), '.pi', 'agent', 'parallel-waggle.json')
const projectFile = (project: string) => path.join(project, '.openwaggle', 'waggle.json')
const piProjectFile = (project: string) => path.join(project, '.pi', 'waggle.json')

async function writeJson(file: string, content: unknown) {
  await fs.mkdir(path.dirname(file), { recursive: true })
  await fs.writeFile(file, JSON.stringify(content))
}

const names = async (projectPath?: string) =>
  (await run((repository) => repository.listLineups(projectPath))).map((entry) => entry.name)

// The test file's home folder is shared by its tests, so each starts with no settings.
beforeEach(async () => {
  await fs.rm(path.join(os.homedir(), '.openwaggle'), { recursive: true, force: true })
  await fs.rm(path.join(os.homedir(), '.pi'), { recursive: true, force: true })
})

describe('SettingsParallelWaggleRepositoryLive: the newer Lineup of one scope wins', () => {
  it('lists a Pi file’s newer Lineup over the OpenWaggle file’s, and the OpenWaggle one when it is newer', async () => {
    await writeJson(piUserFile(), {
      parallel: {
        lineups: [lineup('Pi newer', 'a', 1, 9), lineup('Pi older', 'b', 1, 2)],
      },
    })
    await writeJson(userFile(), {
      parallel: {
        lineups: [lineup('App older', 'a', 1, 5), lineup('App newer', 'b', 1, 6)],
      },
    })

    await expect(names()).resolves.toEqual(['Pi newer', 'App newer'])
  })

  it('gives a tie to the OpenWaggle file, in the user and the project scope', async () => {
    const project = await temporaryTestDirectory('parallel-waggle-newer-tie-')
    await writeJson(piUserFile(), { parallel: { lineups: [lineup('Pi user', 'a', 1, 4)] } })
    await writeJson(userFile(), { parallel: { lineups: [lineup('App user', 'a', 1, 4)] } })
    await writeJson(piProjectFile(project), {
      parallel: { lineups: [lineup('Pi project', 'b', 1, 4)] },
    })
    await writeJson(projectFile(project), {
      parallel: { lineups: [lineup('App project', 'b', 1, 4)] },
    })

    await expect(names(project)).resolves.toEqual(['App user', 'App project'])
  })

  it('lists the OpenWaggle file’s newer Lineup over the legacy parallel-waggle.json’s, and the older one under it', async () => {
    await writeJson(legacyUserFile(), {
      lineups: [lineup('Legacy newer', 'a', 1, 9), lineup('Legacy older', 'b', 1, 2)],
    })
    await writeJson(userFile(), {
      parallel: { lineups: [lineup('App older', 'a', 1, 5), lineup('App newer', 'b', 1, 6)] },
    })

    await expect(names()).resolves.toEqual(['Legacy newer', 'App newer'])
  })

  it('keeps a project Lineup above a user one, whichever is newer', async () => {
    const project = await temporaryTestDirectory('parallel-waggle-newer-scopes-')
    await writeJson(userFile(), { parallel: { lineups: [lineup('User, newer', 'a', 1, 90)] } })
    await writeJson(projectFile(project), {
      parallel: { lineups: [lineup('Project, older', 'a', 1, 3)] },
    })

    await expect(names(project)).resolves.toEqual(['Project, older'])
  })

  it('shows an edit made in the app of a Lineup that only a Pi file holds, then a newer Pi edit', async () => {
    await writeJson(piUserFile(), { parallel: { lineups: [lineup('From Pi', 'pi-one', 3, 4)] } })

    await run((repository) =>
      repository.saveLineup({
        name: 'Edited',
        models: lineup('x', 'x', 1, 1).models,
        id: LineupId('pi-one'),
      }),
    )
    await expect(names()).resolves.toEqual(['Edited'])

    await writeJson(piUserFile(), {
      parallel: { lineups: [lineup('Pi edited again', 'pi-one', 3, Date.now() + 10_000)] },
    })
    await expect(names()).resolves.toEqual(['Pi edited again'])
  })

  it('hides a Lineup that the app deleted from both files while the Pi one is unchanged', async () => {
    await writeJson(piUserFile(), { parallel: { lineups: [lineup('From Pi', 'a', 1, 2)] } })
    await run((repository) =>
      repository.saveLineup({
        name: 'Edited',
        models: lineup('x', 'x', 1, 1).models,
        id: LineupId('a'),
      }),
    )

    await run((repository) => repository.deleteLineup(LineupId('a')))

    await expect(names()).resolves.toEqual([])
  })
})
