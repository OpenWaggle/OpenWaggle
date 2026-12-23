import '../../install-node-platform-services'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { loadPiWagglePresetLayers } from '@openwaggle/pi-waggle/presets'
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

function runLineups<A>(
  use: (repository: ParallelWaggleSettingsRepositoryShape) => Effect.Effect<A>,
) {
  return Effect.runPromise(
    Effect.gen(function* () {
      return yield* use(yield* ParallelWaggleSettingsRepository)
    }).pipe(Effect.provide(SettingsParallelWaggleRepositoryLive)),
  )
}

type ParallelWaggleSettingsRepositoryShape = typeof ParallelWaggleSettingsRepository.Service

const lineup = (id: string, name: string) => ({
  id,
  name,
  models: [
    { model: SupportedModelId('anthropic/claude-test'), thinkingLevel: 'high', attempts: 2 },
  ],
  createdAt: 1,
  updatedAt: 1,
})

describe('removing what only a Pi or legacy file holds (ADR 0103)', () => {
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
  const presetNames = async (projectPath: string | null) =>
    (await runWithRepository((repository) => repository.list(projectPath)))
      .filter((preset) => !preset.isBuiltIn)
      .map((preset) => preset.name)

  beforeEach(async () => {
    root = await fs.mkdtemp(path.join(os.tmpdir(), 'ow-waggle-removal-'))
    state.homeDir = path.join(root, 'home')
    project = path.join(root, 'project')
    await fs.mkdir(project, { recursive: true })
  })

  afterEach(() => fs.rm(root, { recursive: true, force: true }))

  it('hides a pair only a Pi file holds, and writes nothing to the Pi file', async () => {
    await seed(at().piUser, {
      sequential: { presets: [createPreset({ id: 'pi', name: 'Pi pair' })] },
    })
    const before = await fs.readFile(at().piUser, 'utf-8')

    await runWithRepository((repository) => repository.delete(WagglePresetId('pi')))

    expect(await presetNames(null)).toEqual([])
    expect(await readJson(at().user)).toEqual({ sequential: { presets: [], removed: ['pi'] } })
    expect(await fs.readFile(at().piUser, 'utf-8')).toBe(before)
  })

  it('hides a pair only the legacy file holds', async () => {
    await seed(at().legacyUser, { wagglePresets: [createPreset({ id: 'old', name: 'Old pair' })] })
    const before = await fs.readFile(at().legacyUser, 'utf-8')

    await runWithRepository((repository) => repository.delete(WagglePresetId('old')))

    expect(await presetNames(null)).toEqual([])
    expect(await fs.readFile(at().legacyUser, 'utf-8')).toBe(before)
  })

  it('removes the saved copy too, so deleting an edited legacy pair hides it', async () => {
    await seed(at().legacyUser, { wagglePresets: [createPreset({ id: 'old', name: 'Old' })] })
    await runWithRepository((repository) =>
      repository.save(createPreset({ id: 'old', name: 'Old, edited' })),
    )
    expect(await presetNames(null)).toEqual(['Old, edited'])

    await runWithRepository((repository) => repository.delete(WagglePresetId('old')))

    expect(await presetNames(null)).toEqual([])
    expect(await readJson(at().user)).toEqual({ sequential: { presets: [], removed: ['old'] } })
  })

  it('shows the pair again when it is saved again', async () => {
    await seed(at().piUser, {
      sequential: { presets: [createPreset({ id: 'pi', name: 'Pi pair' })] },
    })
    await runWithRepository((repository) => repository.delete(WagglePresetId('pi')))

    await runWithRepository((repository) =>
      repository.save(createPreset({ id: 'pi', name: 'Back' })),
    )

    expect(await presetNames(null)).toEqual(['Back'])
    expect(await readJson(at().user)).toEqual({
      sequential: { presets: [expect.objectContaining({ id: 'pi' })], removed: ['pi'] },
    })
  })

  it('hides a project pair within that project only, and the user copy shows through', async () => {
    await seed(at().piProject, {
      sequential: { presets: [createPreset({ id: 'shared', name: 'Project pair' })] },
    })
    await seed(at().piUser, {
      sequential: { presets: [createPreset({ id: 'shared', name: 'User pair' })] },
    })

    await runWithRepository((repository) => repository.delete(WagglePresetId('shared'), project))

    expect(await presetNames(project)).toEqual(['User pair'])
    expect(await presetNames(null)).toEqual(['User pair'])
    expect(await readJson(at().project)).toEqual({
      sequential: { presets: [], removed: ['shared'] },
    })
  })

  it('does not record a removal for a pair no lower file holds', async () => {
    await runWithRepository((repository) =>
      repository.save(createPreset({ id: 'mine', name: 'Mine' })),
    )

    await runWithRepository((repository) => repository.delete(WagglePresetId('mine')))

    expect(await readJson(at().user)).toEqual({ sequential: { presets: [] } })
  })

  it('leaves pi-waggle seeing its own .pi entry, and keeps the record when it writes', async () => {
    await seed(at().piProject, {
      sequential: { presets: [createPreset({ id: 'pi', name: 'Pi pair' })] },
    })
    await runWithRepository((repository) => repository.delete(WagglePresetId('pi'), project))
    expect(await presetNames(project)).toEqual([])

    const layers = await loadPiWagglePresetLayers(project)

    expect(layers.projectPresets.map((preset) => preset.id)).toEqual(['pi'])
    expect(await readJson(at().project)).toMatchObject({ sequential: { removed: ['pi'] } })
  })

  it('hides a Lineup only a Pi file of the user holds, and shows it when saved again, since a file never hides its own', async () => {
    await seed(at().piUser, { parallel: { lineups: [lineup('pi-one', 'From Pi')] } })
    const before = await fs.readFile(at().piUser, 'utf-8')

    await runLineups((repository) => repository.deleteLineup(LineupId('pi-one')))

    await expect(runLineups((repository) => repository.listLineups())).resolves.toEqual([])
    expect(await readJson(at().user)).toMatchObject({ parallel: { removedLineups: ['pi-one'] } })
    expect(await fs.readFile(at().piUser, 'utf-8')).toBe(before)

    await runLineups((repository) =>
      repository.saveLineup({
        id: LineupId('pi-one'),
        name: 'Back',
        models: lineup('', '').models.map((entry) => ({ ...entry, thinkingLevel: 'low' as const })),
      }),
    )

    await expect(runLineups((repository) => repository.listLineups())).resolves.toEqual([
      expect.objectContaining({ name: 'Back' }),
    ])
  })

  it('hides a project .pi Lineup within the project only', async () => {
    await seed(at().piProject, { parallel: { lineups: [lineup('team', 'Team')] } })
    await seed(at().piUser, { parallel: { lineups: [lineup('mine', 'Mine')] } })

    await runLineups((repository) => repository.deleteLineup(LineupId('team'), project))

    const names = async (projectPath?: string) =>
      (await runLineups((repository) => repository.listLineups(projectPath))).map((l) => l.name)
    await expect(names(project)).resolves.toEqual(['Mine'])
    await expect(names()).resolves.toEqual(['Mine'])
    expect(await readJson(at().project)).toMatchObject({ parallel: { removedLineups: ['team'] } })
    expect(await readJson(at().piProject)).toEqual({
      parallel: { lineups: [lineup('team', 'Team')] },
    })
  })

  it('stops a removed Lineup being the default, and keeps the other section', async () => {
    await seed(at().piUser, {
      parallel: { lineups: [lineup('pi-one', 'From Pi')], defaultLineup: 'pi-one' },
    })
    await seed(at().user, { sequential: { removed: ['x'] } })
    await expect(runLineups((repository) => repository.getDefaultLineup())).resolves.toMatchObject({
      id: 'pi-one',
    })

    await runLineups((repository) => repository.deleteLineup(LineupId('pi-one')))

    await expect(runLineups((repository) => repository.getDefaultLineup())).resolves.toBeNull()
    expect(await readJson(at().user)).toMatchObject({ sequential: { removed: ['x'] } })
  })
})
