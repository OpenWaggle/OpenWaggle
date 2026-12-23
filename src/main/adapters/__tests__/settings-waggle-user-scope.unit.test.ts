import '../../install-node-platform-services'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { LineupId, SupportedModelId, WagglePresetId } from '@shared/types/brand'
import * as Effect from 'effect/Effect'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const state = vi.hoisted(() => ({ homeDir: '' }))

vi.mock(import('../platform/platform-info'), async (importOriginal) => ({
  ...(await importOriginal()),
  homeDirectory: () => state.homeDir,
}))

import { ParallelWaggleSettingsRepository } from '../../ports/parallel-waggle-settings-repository'
import { SettingsParallelWaggleRepositoryLive } from '../settings-parallel-waggle-repository'
import { createPreset, runWithRepository } from './settings-waggle-presets-repository.test-support'

type LineupsRepository = typeof ParallelWaggleSettingsRepository.Service

function runLineups<A>(use: (repository: LineupsRepository) => Effect.Effect<A>) {
  return Effect.runPromise(
    Effect.gen(function* () {
      return yield* use(yield* ParallelWaggleSettingsRepository)
    }).pipe(Effect.provide(SettingsParallelWaggleRepositoryLive)),
  )
}

const lineup = (id: string, name: string) => ({
  id,
  name,
  models: [
    {
      model: SupportedModelId('anthropic/claude-test'),
      thinkingLevel: 'high' as const,
      attempts: 2,
    },
  ],
  createdAt: 1,
  updatedAt: 1,
})

/**
 * The Waggle Mode page and the composer always send the selected project, and list the user's
 * entries with the project's. Delete must reach the scope an entry lives in (ADR 0103); a save
 * keeps going to the selected project, as it did before waggle.json.
 */
describe('a project is selected, and the entry lives in the user scope', () => {
  let root = ''
  let project = ''
  const at = () => ({
    legacyUser: path.join(state.homeDir, '.pi', 'agent', 'waggle-presets.json'),
    piUser: path.join(state.homeDir, '.pi', 'agent', 'waggle.json'),
    user: path.join(state.homeDir, '.openwaggle', 'waggle.json'),
    piProject: path.join(project, '.pi', 'waggle.json'),
    project: path.join(project, '.openwaggle', 'waggle.json'),
  })

  async function seed(file: string, content: unknown) {
    await fs.mkdir(path.dirname(file), { recursive: true })
    await fs.writeFile(file, `${JSON.stringify(content)}\n`, 'utf-8')
  }
  const readJson = async (file: string) => {
    const parsed: unknown = JSON.parse(await fs.readFile(file, 'utf-8'))
    return parsed
  }
  const exists = (file: string) =>
    fs.access(file).then(
      () => true,
      () => false,
    )
  const pairNames = async (projectPath: string | null) =>
    (await runWithRepository((repository) => repository.list(projectPath)))
      .filter((preset) => !preset.isBuiltIn)
      .map((preset) => preset.name)
  const lineupNames = async (projectPath?: string) =>
    (await runLineups((repository) => repository.listLineups(projectPath))).map((l) => l.name)

  beforeEach(async () => {
    root = await fs.mkdtemp(path.join(os.tmpdir(), 'ow-waggle-user-scope-'))
    state.homeDir = path.join(root, 'home')
    project = path.join(root, 'project')
    await fs.mkdir(project, { recursive: true })
  })

  afterEach(() => fs.rm(root, { recursive: true, force: true }))

  it('deletes a pair only ~/.pi/agent/waggle.json holds, recording it in ~/.openwaggle/waggle.json', async () => {
    await seed(at().piUser, {
      sequential: { presets: [createPreset({ id: 'u', name: 'User pair' })] },
    })
    const before = await fs.readFile(at().piUser, 'utf-8')
    expect(await pairNames(project)).toEqual(['User pair'])

    await runWithRepository((repository) => repository.delete(WagglePresetId('u'), project))

    expect(await pairNames(project)).toEqual([])
    expect(await pairNames(null)).toEqual([])
    expect(await readJson(at().user)).toEqual({
      sequential: { presets: [], removed: [{ id: 'u', fingerprint: 100 }] },
    })
    expect(await exists(at().project)).toBe(false)
    expect(await fs.readFile(at().piUser, 'utf-8')).toBe(before)
  })

  it('deletes a pair only ~/.pi/agent/waggle-presets.json holds', async () => {
    await seed(at().legacyUser, { wagglePresets: [createPreset({ id: 'old', name: 'Old pair' })] })
    const before = await fs.readFile(at().legacyUser, 'utf-8')

    await runWithRepository((repository) => repository.delete(WagglePresetId('old'), project))

    expect(await pairNames(project)).toEqual([])
    expect(await pairNames(null)).toEqual([])
    expect(await readJson(at().user)).toMatchObject({
      sequential: { removed: [{ id: 'old', fingerprint: 100 }] },
    })
    expect(await exists(at().project)).toBe(false)
    expect(await fs.readFile(at().legacyUser, 'utf-8')).toBe(before)
  })

  it('deletes a pair of ~/.openwaggle/waggle.json itself', async () => {
    await seed(at().user, { sequential: { presets: [createPreset({ id: 'mine', name: 'Mine' })] } })

    await runWithRepository((repository) => repository.delete(WagglePresetId('mine'), project))

    expect(await pairNames(project)).toEqual([])
    expect(await readJson(at().user)).toEqual({ sequential: { presets: [] } })
    expect(await exists(at().project)).toBe(false)
  })

  it('deletes in the project when the project lists the id, and keeps the user pair', async () => {
    await seed(at().piUser, {
      sequential: { presets: [createPreset({ id: 'x', name: 'User x' })] },
    })
    await seed(at().piProject, {
      sequential: { presets: [createPreset({ id: 'x', name: 'Project x' })] },
    })

    await runWithRepository((repository) => repository.delete(WagglePresetId('x'), project))

    expect(await pairNames(project)).toEqual(['User x'])
    expect(await exists(at().user)).toBe(false)
  })

  it('deletes a Lineup only ~/.pi/agent/waggle.json holds', async () => {
    await seed(at().piUser, { parallel: { lineups: [lineup('u', 'User lineup')] } })
    const before = await fs.readFile(at().piUser, 'utf-8')
    expect(await lineupNames(project)).toEqual(['User lineup'])

    await runLineups((repository) => repository.deleteLineup(LineupId('u'), project))

    expect(await lineupNames(project)).toEqual([])
    expect(await lineupNames()).toEqual([])
    expect(await readJson(at().user)).toMatchObject({
      parallel: { removedLineups: [{ id: 'u', fingerprint: 1 }] },
    })
    expect(await exists(at().project)).toBe(false)
    expect(await fs.readFile(at().piUser, 'utf-8')).toBe(before)
  })

  it('deletes a Lineup of ~/.openwaggle/waggle.json, and a project Lineup in the project', async () => {
    await seed(at().user, { parallel: { lineups: [lineup('u', 'User lineup')] } })
    await seed(at().project, { parallel: { lineups: [lineup('p', 'Project lineup')] } })

    await runLineups((repository) => repository.deleteLineup(LineupId('u'), project))
    expect(await lineupNames(project)).toEqual(['Project lineup'])

    await runLineups((repository) => repository.deleteLineup(LineupId('p'), project))
    expect(await lineupNames(project)).toEqual([])
    expect(await readJson(at().user)).toMatchObject({ parallel: { lineups: [] } })
    expect(await readJson(at().project)).toMatchObject({ parallel: { lineups: [] } })
  })

  it('saves new and edited pairs and Lineups into the selected project, as before waggle.json, and leaves the user files', async () => {
    await seed(at().legacyUser, { wagglePresets: [createPreset({ id: 'old', name: 'Old pair' })] })
    await seed(at().piUser, { parallel: { lineups: [lineup('u', 'User lineup')] } })
    const userFiles = await Promise.all(
      [at().legacyUser, at().piUser].map((f) => fs.readFile(f, 'utf-8')),
    )

    await runWithRepository((repository) =>
      repository.save(createPreset({ id: 'fresh', name: 'Fresh' }), project),
    )
    await runWithRepository((repository) =>
      repository.save(createPreset({ id: 'old', name: 'Old pair, edited' }), project),
    )
    await runLineups((repository) =>
      repository.saveLineup(
        { id: LineupId('u'), name: 'User lineup, edited', models: lineup('', '').models },
        project,
      ),
    )
    await runLineups((repository) =>
      repository.saveLineup({ name: 'Fresh lineup', models: lineup('', '').models }, project),
    )

    expect(await readJson(at().project)).toMatchObject({
      sequential: { presets: [{ id: 'fresh' }, { id: 'old', name: 'Old pair, edited' }] },
      parallel: { lineups: [{ id: 'u', name: 'User lineup, edited' }, { name: 'Fresh lineup' }] },
    })
    expect(await exists(at().user)).toBe(false)
    expect(
      await Promise.all([at().legacyUser, at().piUser].map((f) => fs.readFile(f, 'utf-8'))),
    ).toEqual(userFiles)
    expect((await pairNames(project)).toSorted()).toEqual(['Fresh', 'Old pair, edited'])
  })
})
