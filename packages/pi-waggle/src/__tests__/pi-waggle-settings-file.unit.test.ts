import { mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const state = vi.hoisted(() => ({ home: '' }))

vi.mock('node:os', async (importOriginal) => ({
  ...(await importOriginal<typeof import('node:os')>()),
  homedir: () => state.home,
}))

import {
  combinePiWagglePresetFiles,
  getPiWaggleProjectPresetsPath,
  getPiWaggleProjectSettingsPath,
  getPiWaggleUserPresetsPath,
  getPiWaggleUserSettingsPath,
  readPiWaggleSettingsFileData,
  writePiWagglePresetsFile,
  writePiWaggleSettingsFileData,
} from '../preset-storage.js'
import {
  deletePiWaggleCustomPreset,
  loadPiWagglePresetLayers,
  mergePiWagglePresetLayers,
  savePiWagglePreset,
  suppressPiWaggleBuiltInPreset,
} from '../presets.js'
import { customPreset } from './pi-waggle-command-harness.js'

async function writeJson(filePath: string, value: unknown) {
  await mkdir(dirname(filePath), { recursive: true })
  await writeFile(filePath, JSON.stringify(value), 'utf-8')
}

async function readJson(filePath: string) {
  const parsed: unknown = JSON.parse(await readFile(filePath, 'utf-8'))
  return parsed
}

const lineup = { id: 'lineup-1', name: 'Reviewers', models: [] }

describe('pi-waggle waggle.json', () => {
  let root = ''
  let project = ''

  beforeEach(async () => {
    root = await mkdtemp(join(tmpdir(), 'pi-waggle-settings-'))
    state.home = join(root, 'home')
    project = join(root, 'project')
    await mkdir(project, { recursive: true })
  })

  afterEach(() => rm(root, { recursive: true, force: true }))

  it('reads the presets and hidden built-ins of the sequential section only', async () => {
    const file = getPiWaggleProjectSettingsPath(project)
    await writeJson(file, {
      sequential: {
        presets: [customPreset('mine', 'Mine'), { id: 'broken' }],
        hiddenBuiltInPresetIds: ['debate', 'debate', ' '],
      },
      parallel: { lineups: [lineup], defaultLineup: 'lineup-1' },
    })

    const data = await readPiWaggleSettingsFileData(file)

    expect(data.wagglePresets.map((preset) => preset.id)).toEqual(['mine'])
    expect(data.hiddenBuiltInPresetIds).toEqual(['debate'])
  })

  it('reads nothing from a missing file and creates none', async () => {
    const file = getPiWaggleUserSettingsPath()

    await expect(readPiWaggleSettingsFileData(file)).resolves.toEqual({
      wagglePresets: [],
      hiddenBuiltInPresetIds: [],
    })
    await expect(readFile(file, 'utf-8')).rejects.toThrow()
  })

  it('writes only the sequential section and keeps parallel and unknown keys as they were', async () => {
    const file = getPiWaggleProjectSettingsPath(project)
    const parallel = {
      lineups: [lineup],
      defaults: { workspace: 'shared-folder' },
      defaultLineup: 'lineup-1',
    }
    await writeJson(file, {
      $comment: 'mine',
      sequential: { presets: [], note: 'from a newer release' },
      parallel,
    })

    await savePiWagglePreset({
      cwd: project,
      scope: 'project',
      preset: customPreset('mine', 'Mine'),
    })
    await suppressPiWaggleBuiltInPreset({ cwd: project, scope: 'project', presetId: 'debate' })

    const stored = await readJson(file)
    expect(stored).toMatchObject({
      $comment: 'mine',
      parallel,
      sequential: {
        note: 'from a newer release',
        presets: [expect.objectContaining({ id: 'mine' })],
        hiddenBuiltInPresetIds: ['debate'],
      },
    })
  })

  it("creates the user file in Pi's agent folder with a sequential section only", async () => {
    await savePiWagglePreset({ scope: 'user', preset: customPreset('mine', 'Mine') })

    expect(await readJson(getPiWaggleUserSettingsPath())).toEqual({
      sequential: { presets: [expect.objectContaining({ id: 'mine' })] },
    })
    expect(await readdir(dirname(getPiWaggleUserSettingsPath()))).toEqual(['waggle.json'])
  })

  it('refuses to overwrite a file that is not JSON or not an object', async () => {
    const file = getPiWaggleProjectSettingsPath(project)
    await mkdir(dirname(file), { recursive: true })
    await writeFile(file, '{ nope', 'utf-8')
    await expect(
      writePiWaggleSettingsFileData(file, { wagglePresets: [], hiddenBuiltInPresetIds: [] }),
    ).rejects.toThrow()
    await writeFile(file, '[1]', 'utf-8')
    await expect(
      writePiWaggleSettingsFileData(file, { wagglePresets: [], hiddenBuiltInPresetIds: [] }),
    ).rejects.toThrow(/does not hold a JSON object/u)

    expect(await readFile(file, 'utf-8')).toBe('[1]')
  })

  it('keeps every preset of saves made at once', async () => {
    await Promise.all([
      savePiWagglePreset({ scope: 'user', preset: customPreset('one', 'One') }),
      savePiWagglePreset({ scope: 'user', preset: customPreset('two', 'Two') }),
      savePiWagglePreset({ scope: 'user', preset: customPreset('three', 'Three') }),
    ])

    const data = await readPiWaggleSettingsFileData(getPiWaggleUserSettingsPath())
    expect(data.wagglePresets.map((preset) => preset.id).toSorted()).toEqual([
      'one',
      'three',
      'two',
    ])
  })

  it('deletes a preset from waggle.json and never writes the legacy file', async () => {
    const legacy = getPiWaggleUserPresetsPath()
    await writePiWagglePresetsFile(legacy, [customPreset('legacy-one', 'Legacy One')])
    const before = await readFile(legacy, 'utf-8')
    await savePiWagglePreset({ scope: 'user', preset: customPreset('mine', 'Mine') })

    await deletePiWaggleCustomPreset({ scope: 'user', presetId: 'mine' })

    expect(await readFile(legacy, 'utf-8')).toBe(before)
    expect(
      (await readPiWaggleSettingsFileData(getPiWaggleUserSettingsPath())).wagglePresets,
    ).toEqual([])
  })

  it('reads the legacy file below waggle.json in each scope, and a project over the user', async () => {
    await writePiWagglePresetsFile(getPiWaggleUserPresetsPath(), [
      customPreset('shared', 'Legacy user'),
      customPreset('legacy-only', 'Legacy only'),
    ])
    await writeJson(getPiWaggleUserSettingsPath(), {
      sequential: { presets: [customPreset('shared', 'Settings user')] },
    })
    await writePiWagglePresetsFile(getPiWaggleProjectPresetsPath(project), [
      customPreset('project-shared', 'Legacy project'),
      customPreset('shared', 'Legacy project over user'),
    ])
    await writeJson(getPiWaggleProjectSettingsPath(project), {
      sequential: { presets: [customPreset('project-shared', 'Settings project')] },
    })

    const resolved = mergePiWagglePresetLayers(await loadPiWagglePresetLayers(project))
    const names = new Map(resolved.map((entry) => [entry.preset.id, entry.preset.name]))

    expect(names.get('legacy-only')).toBe('Legacy only')
    expect(names.get('project-shared')).toBe('Settings project')
    expect(names.get('shared')).toBe('Legacy project over user')
  })

  it('combines files lowest first, so the later preset wins in the merge, and keeps every hidden id', () => {
    const combined = combinePiWagglePresetFiles([
      { wagglePresets: [customPreset('a', 'First')], hiddenBuiltInPresetIds: ['debate'] },
      { wagglePresets: [customPreset('a', 'Second')], hiddenBuiltInPresetIds: ['red-team'] },
    ])

    const merged = mergePiWagglePresetLayers({
      builtIns: [],
      userPresets: combined.wagglePresets,
      projectPresets: [],
      userHiddenBuiltInPresetIds: [],
      projectHiddenBuiltInPresetIds: [],
    })
    expect(merged.map((entry) => entry.preset.name)).toEqual(['Second'])
    expect(combined.hiddenBuiltInPresetIds).toEqual(['debate', 'red-team'])
  })
})
