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

async function writeJson(file: string, content: unknown) {
  await fs.mkdir(path.dirname(file), { recursive: true })
  await fs.writeFile(file, JSON.stringify(content))
}

// The test file's home folder is shared by its tests, so each starts with no settings.
beforeEach(async () => {
  await fs.rm(path.join(os.homedir(), '.openwaggle'), { recursive: true, force: true })
  await fs.rm(path.join(os.homedir(), '.pi'), { recursive: true, force: true })
})

describe('SettingsParallelWaggleRepositoryLive: createdAt of an edited Lineup', () => {
  const input = (id: string) => ({
    id: LineupId(id),
    name: 'Edited',
    models: lineup('x', 'x', 1, 1).models,
  })

  it.each([
    ['a Pi file', () => piUserFile(), (body: unknown) => ({ parallel: body })],
    ['the legacy parallel-waggle.json', () => legacyUserFile(), (body: unknown) => body],
  ])('keeps the createdAt of a Lineup only %s holds', async (_label, file, wrap) => {
    await writeJson(file(), wrap({ lineups: [lineup('Lower', 'low', 1234, 5678)] }))

    const saved = await run((repository) => repository.saveLineup(input('low')))

    expect(saved.createdAt).toBe(1234)
    expect(saved.updatedAt).toBeGreaterThan(5678)
  })

  it('keeps the createdAt of a user Lineup that a project edit saves, and stamps a new Lineup now', async () => {
    const project = await temporaryTestDirectory('parallel-waggle-created-at-')
    await writeJson(userFile(), { parallel: { lineups: [lineup('User', 'u', 77, 88)] } })

    const edited = await run((repository) => repository.saveLineup(input('u'), project))
    const before = Date.now()
    const created = await run((repository) =>
      repository.saveLineup({ name: 'New', models: input('x').models }, project),
    )

    expect(edited.createdAt).toBe(77)
    expect(created.createdAt).toBeGreaterThanOrEqual(before)
  })
})
