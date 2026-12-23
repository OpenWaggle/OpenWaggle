import '../../install-node-platform-services'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { SupportedModelId } from '@shared/types/brand'
import * as Effect from 'effect/Effect'
import { beforeEach, describe, expect, it } from 'vitest'
import { ParallelWaggleSettingsRepository } from '../../ports/parallel-waggle-settings-repository'
import { temporaryTestDirectory } from '../../test-support/temporary-test-directory'
import { SettingsParallelWaggleRepositoryLive } from '../settings-parallel-waggle-repository'
import { createPreset, runWithRepository } from './settings-waggle-presets-repository.test-support'

function saveLineup(project?: string) {
  return Effect.runPromise(
    Effect.gen(function* () {
      const repository = yield* ParallelWaggleSettingsRepository
      return yield* repository.saveLineup(
        {
          name: 'Reviewers',
          models: [
            {
              model: SupportedModelId('anthropic/claude-test'),
              thinkingLevel: 'high',
              attempts: 1,
            },
            { model: SupportedModelId('openai/gpt-test'), thinkingLevel: 'low', attempts: 1 },
          ],
        },
        project,
      )
    }).pipe(Effect.provide(SettingsParallelWaggleRepositoryLive)),
  )
}

const userFile = () => path.join(os.homedir(), '.openwaggle', 'waggle.json')
const permissions = async (file: string) => (await fs.stat(file)).mode & 0o777

beforeEach(async () => {
  await fs.rm(path.join(os.homedir(), '.openwaggle'), { recursive: true, force: true })
})

describe('the waggle.json files the app creates', () => {
  it('are private to the person, as the Lineups file was before ADR 0103', async () => {
    const project = await temporaryTestDirectory('waggle-file-mode-')

    await saveLineup()
    await saveLineup(project)
    await runWithRepository((repository) =>
      repository.save(createPreset({ id: 'a', name: 'A' }), project),
    )

    expect(await permissions(userFile())).toBe(0o600)
    expect(await permissions(path.join(project, '.openwaggle', 'waggle.json'))).toBe(0o600)
  })

  it('keep the mode a person gave an existing file', async () => {
    await saveLineup()
    await fs.chmod(userFile(), 0o640)

    await runWithRepository((repository) => repository.save(createPreset({ id: 'a', name: 'A' })))
    await saveLineup()

    expect(await permissions(userFile())).toBe(0o640)
  })
})
