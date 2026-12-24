import '../../install-node-platform-services'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { SupportedModelId } from '@shared/types/brand'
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
      { model: SupportedModelId('anthropic/claude-test'), thinkingLevel: 'high', attempts: 1 },
    ],
  } satisfies LineupInput
}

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

async function saved(name: string, project?: string) {
  return run((repository) => repository.saveLineup(lineup(name), project))
}

beforeEach(async () => {
  await fs.rm(path.join(os.homedir(), '.openwaggle'), { recursive: true, force: true })
  await fs.rm(path.join(os.homedir(), '.pi'), { recursive: true, force: true })
})

describe('SettingsParallelWaggleRepositoryLive: deleting a default Lineup', () => {
  it("clears the user's choice in the user's file, and no other key of it", async () => {
    const mine = await saved('Mine')
    const other = await saved('Other')
    await run((repository) => repository.setDefaultLineup(mine.id))

    await run((repository) => repository.deleteLineup(mine.id))

    await expect(readJson(userFile())).resolves.toEqual({ parallel: { lineups: [other] } })
    await expect(run((repository) => repository.getDefaultLineups())).resolves.toEqual({
      effective: null,
      ownId: null,
      projectId: null,
    })
  })

  it("clears the project's choice in the project's file, and the user's follows nothing", async () => {
    const project = await temporaryTestDirectory('parallel-waggle-delete-project-default-')
    const mine = await saved('Mine')
    const team = await saved('Team', project)
    await run((repository) => repository.setDefaultLineup(mine.id))
    await run((repository) => repository.setDefaultLineup(team.id, project))

    await run((repository) => repository.deleteLineup(team.id, project))

    await expect(readJson(projectFile(project))).resolves.toEqual({ parallel: { lineups: [] } })
    await expect(run((repository) => repository.getDefaultLineups(project))).resolves.toEqual({
      effective: mine,
      ownId: mine.id,
      projectId: null,
    })
  })

  it("clears a user's choice that named the project Lineup, as it no longer names anything", async () => {
    const project = await temporaryTestDirectory('parallel-waggle-delete-user-names-project-')
    const team = await saved('Team', project)
    await writeJson(userFile(), { parallel: { defaultLineup: team.id } })

    await run((repository) => repository.deleteLineup(team.id, project))

    await expect(readJson(userFile())).resolves.toEqual({ parallel: {} })
  })

  it("clears the project's choice when the user's Lineup it named is deleted from inside the project", async () => {
    const project = await temporaryTestDirectory('parallel-waggle-delete-user-lineup-')
    const mine = await saved('Mine')
    await writeJson(projectFile(project), { parallel: { defaultLineup: mine.id } })

    await run((repository) => repository.deleteLineup(mine.id, project))

    await expect(readJson(projectFile(project))).resolves.toEqual({ parallel: {} })
  })

  it('leaves a default that names another Lineup, and a file that holds none, untouched', async () => {
    const project = await temporaryTestDirectory('parallel-waggle-delete-other-default-')
    const mine = await saved('Mine')
    const other = await saved('Other')
    await run((repository) => repository.setDefaultLineup(mine.id))
    const before = await fs.readFile(userFile(), 'utf8')

    await run((repository) => repository.deleteLineup(other.id, project))

    await expect(readJson(userFile())).resolves.toMatchObject({
      parallel: { defaultLineup: mine.id },
    })
    expect(before).toContain(mine.id)
    await expect(fs.access(projectFile(project))).rejects.toThrow()
  })
})

describe('SettingsParallelWaggleRepositoryLive: who can be a project default', () => {
  it('accepts a Lineup saved in the project and refuses one only the user has', async () => {
    const project = await temporaryTestDirectory('parallel-waggle-default-project-only-saved-')
    const mine = await saved('Mine')
    const team = await saved('Team', project)

    await run((repository) => repository.setDefaultLineup(team.id, project))
    await expect(
      run((repository) => repository.setDefaultLineup(mine.id, project)),
    ).rejects.toThrow(/of this scope/u)

    await expect(run((repository) => repository.getDefaultLineups(project))).resolves.toEqual({
      effective: team,
      ownId: null,
      projectId: team.id,
    })
  })

  it("refuses a user default that only the project's files list", async () => {
    const project = await temporaryTestDirectory('parallel-waggle-default-user-refuses-project-')
    const team = await saved('Team', project)

    await expect(run((repository) => repository.setDefaultLineup(team.id))).rejects.toThrow(
      /of this scope/u,
    )
  })

  it('clears a stale project choice, so the user default applies again', async () => {
    const project = await temporaryTestDirectory('parallel-waggle-default-clear-stale-')
    const mine = await saved('Mine')
    await run((repository) => repository.setDefaultLineup(mine.id))
    await writeJson(projectFile(project), { parallel: { defaultLineup: 'gone' } })

    await run((repository) => repository.setDefaultLineup(null, project))

    await expect(run((repository) => repository.getDefaultLineups(project))).resolves.toEqual({
      effective: mine,
      ownId: mine.id,
      projectId: null,
    })
  })
})
