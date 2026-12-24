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
const piProjectFile = (project: string) => path.join(project, '.pi', 'waggle.json')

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

describe('SettingsParallelWaggleRepositoryLive: the four files', () => {
  it('lists Lineups of all four files, and the higher file wins on one id', async () => {
    const project = await temporaryTestDirectory('parallel-waggle-four-files-')
    const piUser = { ...lineup('Pi user'), id: 'a', createdAt: 1, updatedAt: 1 }
    const openwaggleUser = { ...lineup('OpenWaggle user'), id: 'a', createdAt: 2, updatedAt: 2 }
    const piProject = { ...lineup('Pi project'), id: 'b', createdAt: 3, updatedAt: 3 }
    const openwaggleProject = {
      ...lineup('OpenWaggle project'),
      id: 'b',
      createdAt: 4,
      updatedAt: 4,
    }
    const userOnly = { ...lineup('User only'), id: 'c', createdAt: 5, updatedAt: 5 }
    const piProjectOverUser = {
      ...lineup('Pi project over user'),
      id: 'c',
      createdAt: 6,
      updatedAt: 6,
    }
    await writeJson(piUserFile(), { parallel: { lineups: [piUser, userOnly] } })
    await writeJson(userFile(), { parallel: { lineups: [openwaggleUser] } })
    await writeJson(piProjectFile(project), {
      parallel: { lineups: [piProject, piProjectOverUser] },
    })
    await writeJson(projectFile(project), { parallel: { lineups: [openwaggleProject] } })

    const names = async (projectPath?: string) =>
      (await run((repository) => repository.listLineups(projectPath))).map((entry) => entry.name)

    await expect(names()).resolves.toEqual(['User only', 'OpenWaggle user'])
    // Every id appears once: the project beats the user, and `.openwaggle` beats `.pi`.
    await expect(names(project)).resolves.toEqual([
      'OpenWaggle user',
      'Pi project over user',
      'OpenWaggle project',
    ])
  })

  it('does not treat two Lineups with one name and different ids as one', async () => {
    await writeJson(piUserFile(), {
      parallel: { lineups: [{ ...lineup('Same'), id: 'x', createdAt: 1, updatedAt: 1 }] },
    })
    await writeJson(userFile(), {
      parallel: { lineups: [{ ...lineup('Same'), id: 'y', createdAt: 1, updatedAt: 1 }] },
    })

    await expect(run((repository) => repository.listLineups())).resolves.toHaveLength(2)
  })

  it("saves over a Pi file's Lineup in the OpenWaggle file and leaves the Pi file alone", async () => {
    const fromPi = { ...lineup('From Pi'), id: 'pi-one', createdAt: 1, updatedAt: 1 }
    await writeJson(piUserFile(), { parallel: { lineups: [fromPi] } })

    const saved = await run((repository) =>
      repository.saveLineup({ ...lineup('Edited'), id: LineupId('pi-one') }),
    )

    await expect(run((repository) => repository.listLineups())).resolves.toEqual([saved])
    await expect(readJson(piUserFile())).resolves.toEqual({ parallel: { lineups: [fromPi] } })
  })
})

describe('SettingsParallelWaggleRepositoryLive: the default Lineup', () => {
  async function saved(name: string, project?: string) {
    return run((repository) => repository.saveLineup(lineup(name), project))
  }

  it('has none until one is chosen, and creates no file by asking', async () => {
    await expect(run((repository) => repository.getDefaultLineup())).resolves.toBeNull()
    await expect(fs.access(userFile())).rejects.toThrow()
  })

  it("keeps the user's default in the user's OpenWaggle file, and the Lineups beside it", async () => {
    const reviewers = await saved('Reviewers')

    await run((repository) => repository.setDefaultLineup(reviewers.id))

    await expect(run((repository) => repository.getDefaultLineup())).resolves.toEqual(reviewers)
    await expect(readJson(userFile())).resolves.toEqual({
      parallel: { lineups: [reviewers], defaultLineup: reviewers.id },
    })
  })

  it("reads a default from Pi's file, and OpenWaggle's file over it", async () => {
    const fromPi = { ...lineup('From Pi'), id: 'pi-one', createdAt: 1, updatedAt: 1 }
    await writeJson(piUserFile(), { parallel: { lineups: [fromPi], defaultLineup: 'pi-one' } })
    await expect(run((repository) => repository.getDefaultLineup())).resolves.toEqual(fromPi)

    const mine = await saved('Mine')
    await run((repository) => repository.setDefaultLineup(mine.id))

    await expect(run((repository) => repository.getDefaultLineup())).resolves.toEqual(mine)
  })

  it("lets a project's default win inside that project, and only there", async () => {
    const project = await temporaryTestDirectory('parallel-waggle-default-project-')
    const mine = await saved('Mine')
    const team = await saved('Team', project)
    await run((repository) => repository.setDefaultLineup(mine.id))
    await run((repository) => repository.setDefaultLineup(team.id, project))

    await expect(run((repository) => repository.getDefaultLineup(project))).resolves.toEqual(team)
    await expect(run((repository) => repository.getDefaultLineup())).resolves.toEqual(mine)
    await expect(readJson(projectFile(project))).resolves.toEqual({
      parallel: { lineups: [team], defaultLineup: team.id },
    })
  })

  it("follows the user's default in a project that has none, and again after clearing", async () => {
    const project = await temporaryTestDirectory('parallel-waggle-default-clear-')
    const mine = await saved('Mine')
    const team = await saved('Team', project)
    await run((repository) => repository.setDefaultLineup(mine.id))
    await expect(run((repository) => repository.getDefaultLineup(project))).resolves.toEqual(mine)

    await run((repository) => repository.setDefaultLineup(team.id, project))
    await run((repository) => repository.setDefaultLineup(null, project))

    await expect(run((repository) => repository.getDefaultLineup(project))).resolves.toEqual(mine)
    await expect(readJson(projectFile(project))).resolves.toEqual({ parallel: { lineups: [team] } })
  })

  it("falls back to the user's default when the project's names a Lineup nobody can see", async () => {
    const project = await temporaryTestDirectory('parallel-waggle-default-invisible-')
    const mine = await saved('Mine')
    await run((repository) => repository.setDefaultLineup(mine.id))
    await writeJson(projectFile(project), { parallel: { defaultLineup: 'not-saved-anywhere' } })

    await expect(run((repository) => repository.getDefaultLineup(project))).resolves.toEqual(mine)
    await expect(run((repository) => repository.getDefaultLineup())).resolves.toEqual(mine)
  })

  it("resolves to none inside a project whose lineup the user's default names, and outside it", async () => {
    const project = await temporaryTestDirectory('parallel-waggle-default-project-only-')
    const team = await saved('Team', project)
    await writeJson(userFile(), { parallel: { defaultLineup: team.id } })

    await expect(run((repository) => repository.getDefaultLineup())).resolves.toBeNull()
    await expect(run((repository) => repository.getDefaultLineup(project))).resolves.toEqual(team)
  })

  it('resolves to none once the default Lineup is deleted', async () => {
    const mine = await saved('Mine')
    await run((repository) => repository.setDefaultLineup(mine.id))

    await run((repository) => repository.deleteLineup(mine.id))

    await expect(run((repository) => repository.getDefaultLineup())).resolves.toBeNull()
    await expect(readJson(userFile())).resolves.toEqual({ parallel: { lineups: [] } })
  })

  it('refuses a default that names no Lineup of the scope, and writes nothing', async () => {
    const mine = await saved('Mine')
    const project = await temporaryTestDirectory('parallel-waggle-default-refused-')
    const before = await fs.readFile(userFile(), 'utf8')

    await expect(
      run((repository) => repository.setDefaultLineup(LineupId('missing'))),
    ).rejects.toThrow(/saved Lineup/u)
    await expect(
      run((repository) => repository.setDefaultLineup(LineupId('missing'), project)),
    ).rejects.toThrow(/saved Lineup/u)
    // The project's file is shared with the team, so a personal Lineup of the user cannot be its default.
    await expect(
      run((repository) => repository.setDefaultLineup(mine.id, project)),
    ).rejects.toThrow(/of this scope/u)

    await expect(fs.readFile(userFile(), 'utf8')).resolves.toBe(before)
    await expect(fs.access(projectFile(project))).rejects.toThrow()
    await expect(run((repository) => repository.getDefaultLineup(project))).resolves.toBeNull()
  })
})

describe('SettingsParallelWaggleRepositoryLive: which Lineup is the default', () => {
  async function saved(name: string, project?: string) {
    return run((repository) => repository.saveLineup(lineup(name), project))
  }

  it('reports none, then the own choice, outside a project', async () => {
    const mine = await saved('Mine')
    const none = { effective: null, ownId: null, projectId: null }
    await expect(run((repository) => repository.getDefaultLineups())).resolves.toEqual(none)

    await run((repository) => repository.setDefaultLineup(mine.id))

    await expect(run((repository) => repository.getDefaultLineups())).resolves.toEqual({
      effective: mine,
      ownId: mine.id,
      projectId: null,
    })
  })

  it("reports each scope's own choice, and the project's as the one a run uses there", async () => {
    const project = await temporaryTestDirectory('parallel-waggle-default-choices-')
    const mine = await saved('Mine')
    const team = await saved('Team', project)
    await run((repository) => repository.setDefaultLineup(mine.id))
    await run((repository) => repository.setDefaultLineup(team.id, project))

    await expect(run((repository) => repository.getDefaultLineups(project))).resolves.toEqual({
      effective: team,
      ownId: mine.id,
      projectId: team.id,
    })
    await expect(run((repository) => repository.getDefaultLineups())).resolves.toEqual({
      effective: mine,
      ownId: mine.id,
      projectId: null,
    })
  })

  it('reports the same Lineup in both when the project file names a user Lineup by hand', async () => {
    const project = await temporaryTestDirectory('parallel-waggle-default-both-')
    const mine = await saved('Mine')
    await run((repository) => repository.setDefaultLineup(mine.id))
    await writeJson(projectFile(project), { parallel: { defaultLineup: mine.id } })

    await expect(run((repository) => repository.getDefaultLineups(project))).resolves.toEqual({
      effective: mine,
      ownId: mine.id,
      projectId: mine.id,
    })
  })

  it("keeps a stored choice that names no Lineup, and the user's default is the effective one", async () => {
    const project = await temporaryTestDirectory('parallel-waggle-default-stale-')
    const mine = await saved('Mine')
    await run((repository) => repository.setDefaultLineup(mine.id))
    await writeJson(projectFile(project), { parallel: { defaultLineup: 'not-saved-anywhere' } })

    await expect(run((repository) => repository.getDefaultLineups(project))).resolves.toEqual({
      effective: mine,
      ownId: mine.id,
      projectId: 'not-saved-anywhere',
    })
  })

  it("reads Pi's file under OpenWaggle's, as the default itself does", async () => {
    const fromPi = { ...lineup('Pi one'), id: 'pi-one', createdAt: 1, updatedAt: 1 }
    await writeJson(piUserFile(), { parallel: { lineups: [fromPi], defaultLineup: 'pi-one' } })

    await expect(run((repository) => repository.getDefaultLineups())).resolves.toEqual({
      effective: fromPi,
      ownId: 'pi-one',
      projectId: null,
    })
  })
})
