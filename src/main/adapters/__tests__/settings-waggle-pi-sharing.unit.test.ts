import '../../install-node-platform-services'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { loadPiWagglePresetLayers, savePiWagglePreset } from '@openwaggle/pi-waggle/presets'
import { WagglePresetId } from '@shared/types/brand'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const state = vi.hoisted(() => ({ homeDir: '' }))

vi.mock(import('../platform/platform-info'), async (importOriginal) => ({
  ...(await importOriginal()),
  homeDirectory: () => state.homeDir,
}))
// `pi-waggle` finds the user's folder through `node:os`.
vi.mock('node:os', async (importOriginal) => ({
  ...(await importOriginal<typeof import('node:os')>()),
  homedir: () => state.homeDir,
}))

import { createPreset, runWithRepository } from './settings-waggle-presets-repository.test-support'

describe('the app and the pi CLI share Sequential pairs, both ways (ADR 0103)', () => {
  let root = ''
  let project = ''

  beforeEach(async () => {
    root = await fs.mkdtemp(path.join(os.tmpdir(), 'ow-waggle-sharing-'))
    state.homeDir = path.join(root, 'home')
    project = path.join(root, 'project')
    await fs.mkdir(project, { recursive: true })
  })

  afterEach(() => fs.rm(root, { recursive: true, force: true }))

  const piProjectNames = async () =>
    (await loadPiWagglePresetLayers(project)).projectPresets.map((preset) => preset.name)
  const piUserNames = async () =>
    (await loadPiWagglePresetLayers(project)).userPresets.map((preset) => preset.name)
  const appProjectNames = async () =>
    (await runWithRepository((repository) => repository.list(project)))
      .filter((preset) => !preset.isBuiltIn)
      .map((preset) => preset.name)
  const piProjectFile = () => path.join(project, '.pi', 'waggle.json')

  it('shows in pi a pair saved in the app, in the project and the user scope, and an edit of it', async () => {
    await runWithRepository((repository) =>
      repository.save(createPreset({ id: 'team', name: 'Team' }), project),
    )
    await runWithRepository((repository) =>
      repository.save(createPreset({ id: 'mine', name: 'Mine' })),
    )

    expect(await piProjectNames()).toEqual(['Team'])
    expect(await piUserNames()).toEqual(['Mine'])

    await runWithRepository((repository) =>
      repository.save(createPreset({ id: 'team', name: 'Team, edited' }), project),
    )

    expect(await piProjectNames()).toEqual(['Team, edited'])
    await expect(fs.access(piProjectFile())).rejects.toThrow()
  })

  it('hides in pi a pair deleted in the app: its own, a pi one, and one from the legacy file', async () => {
    await runWithRepository((repository) =>
      repository.save(createPreset({ id: 'app', name: 'App pair' }), project),
    )
    await fs.mkdir(path.dirname(piProjectFile()), { recursive: true })
    await fs.writeFile(
      piProjectFile(),
      JSON.stringify({ sequential: { presets: [createPreset({ id: 'pi', name: 'Pi pair' })] } }),
    )
    await fs.writeFile(
      path.join(project, '.pi', 'waggle-presets.json'),
      JSON.stringify({ wagglePresets: [createPreset({ id: 'old', name: 'Old pair' })] }),
    )
    expect((await piProjectNames()).toSorted()).toEqual(['App pair', 'Pi pair'])

    await runWithRepository((repository) => repository.delete(WagglePresetId('app'), project))
    await runWithRepository((repository) => repository.delete(WagglePresetId('pi'), project))

    expect(await piProjectNames()).toEqual([])
    expect(await appProjectNames()).toEqual([])
  })

  it('shows in pi its own newer version of a pair the app deleted, and the app keeps its view', async () => {
    await fs.mkdir(path.dirname(piProjectFile()), { recursive: true })
    await fs.writeFile(
      piProjectFile(),
      JSON.stringify({
        sequential: { presets: [createPreset({ id: 'shared', name: 'Shared', updatedAt: 5 })] },
      }),
    )
    await runWithRepository((repository) => repository.delete(WagglePresetId('shared'), project))
    expect(await piProjectNames()).toEqual([])

    await savePiWagglePreset({
      cwd: project,
      scope: 'project',
      preset: createPreset({ id: 'shared', name: 'Shared, saved in pi again' }),
    })

    expect(await piProjectNames()).toEqual(['Shared, saved in pi again'])
    expect(await appProjectNames()).toEqual(['Shared, saved in pi again'])
  })

  it('shows in the app, and in pi, the newer of two entries that share an id', async () => {
    await fs.mkdir(path.dirname(piProjectFile()), { recursive: true })
    await fs.writeFile(
      piProjectFile(),
      JSON.stringify({
        sequential: { presets: [createPreset({ id: 'dup', name: 'Dup from pi', updatedAt: 5 })] },
      }),
    )
    // The app's save stamps the time, so it is newer than the pi entry above.
    await runWithRepository((repository) =>
      repository.save(createPreset({ id: 'dup', name: 'Dup from the app' }), project),
    )

    expect(await piProjectNames()).toEqual(['Dup from the app'])
    expect(await appProjectNames()).toEqual(['Dup from the app'])

    await savePiWagglePreset({
      cwd: project,
      scope: 'project',
      preset: createPreset({
        id: 'dup',
        name: 'Dup, edited in pi',
        updatedAt: Date.now() + 10_000,
      }),
    })

    expect(await piProjectNames()).toEqual(['Dup, edited in pi'])
    expect(await appProjectNames()).toEqual(['Dup, edited in pi'])
  })

  it('shows in pi an edit made in the app of a pair that lives in the pi file or the legacy file', async () => {
    await fs.mkdir(path.dirname(piProjectFile()), { recursive: true })
    await fs.writeFile(
      path.join(project, '.pi', 'waggle-presets.json'),
      JSON.stringify({ wagglePresets: [createPreset({ id: 'old', name: 'Old', updatedAt: 5 })] }),
    )
    await runWithRepository((repository) =>
      repository.save(createPreset({ id: 'old', name: 'Old, edited in the app' }), project),
    )
    expect(await piProjectNames()).toEqual(['Old, edited in the app'])

    await fs.writeFile(
      piProjectFile(),
      JSON.stringify({
        sequential: { presets: [createPreset({ id: 'in-pi', name: 'In pi', updatedAt: 5 })] },
      }),
    )
    await runWithRepository((repository) =>
      repository.save(createPreset({ id: 'in-pi', name: 'In pi, edited in the app' }), project),
    )

    expect((await piProjectNames()).toSorted()).toEqual([
      'In pi, edited in the app',
      'Old, edited in the app',
    ])
  })

  it('gives a tie to each side’s own file', async () => {
    await runWithRepository((repository) =>
      repository.save(createPreset({ id: 'dup', name: 'Dup from the app' }), project),
    )
    const saved = (await runWithRepository((repository) => repository.list(project))).find(
      (preset) => preset.id === 'dup',
    )
    await savePiWagglePreset({
      cwd: project,
      scope: 'project',
      preset: createPreset({
        id: 'dup',
        name: 'Dup from pi',
        updatedAt: saved?.updatedAt ?? 0,
      }),
    })

    expect(await piProjectNames()).toEqual(['Dup from pi'])
    expect(await appProjectNames()).toEqual(['Dup from the app'])
  })
})
