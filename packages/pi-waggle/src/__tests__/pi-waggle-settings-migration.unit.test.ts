import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import type { ExtensionCommandContext } from '@earendil-works/pi-coding-agent'
import { fromPartial } from '@total-typescript/shoehorn'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const state = vi.hoisted(() => ({ home: '' }))

vi.mock('node:os', async (importOriginal) => ({
  ...(await importOriginal<typeof import('node:os')>()),
  homedir: () => state.home,
}))

import {
  getPiWaggleProjectPresetsPath,
  getPiWaggleProjectSettingsPath,
  getPiWaggleUserPresetsPath,
  getPiWaggleUserSettingsPath,
  piWaggleScopeData,
} from '../preset-storage.js'
import {
  deletePiWaggleCustomPreset,
  hiddenBuiltInPresetsForUi,
  loadPiWagglePresetLayers,
  mergePiWagglePresetLayers,
  restorePiWaggleBuiltInPreset,
  resolvedPresetsForUi,
  savePiWagglePreset,
} from '../presets.js'
import { managePresets } from '../default-preset-management.js'
import { customPreset } from './pi-waggle-command-harness.js'

async function writeJson(filePath: string, value: unknown) {
  await mkdir(dirname(filePath), { recursive: true })
  await writeFile(filePath, JSON.stringify(value), 'utf-8')
}

async function readJson(filePath: string) {
  const parsed: unknown = JSON.parse(await readFile(filePath, 'utf-8'))
  return parsed
}

/** The /waggle preset menu with `pick` choosing from each list by its title; it ends on Back. */
function menuContext(cwd: string, pick: (title: string, options: string[]) => string) {
  const notices: string[] = []
  const ctx = fromPartial<ExtensionCommandContext>({
    cwd,
    hasUI: true,
    ui: {
      select: (title: string, options: string[]) => Promise.resolve(pick(title, options)),
      confirm: () => Promise.resolve(true),
      notify: (message: string) => notices.push(message),
    },
  })
  return { ctx, notices }
}

const ids = (presets: readonly { readonly id: string }[]) => presets.map((preset) => preset.id)

describe('pi-waggle migrates the legacy waggle-presets.json on its first write (ADR 0103)', () => {
  let root = ''
  let project = ''

  beforeEach(async () => {
    root = await mkdtemp(join(tmpdir(), 'pi-waggle-migration-'))
    state.home = join(root, 'home')
    project = join(root, 'project')
    await mkdir(project, { recursive: true })
  })

  afterEach(() => rm(root, { recursive: true, force: true }))

  const projectIds = async () => ids((await loadPiWagglePresetLayers(project)).projectPresets)
  const shownIds = async () =>
    resolvedPresetsForUi(await loadPiWagglePresetLayers(project)).map((entry) => entry.preset.id)

  it('deletes a preset only the legacy file holds, before and after the migration', async () => {
    const legacy = getPiWaggleProjectPresetsPath(project)
    await writeJson(legacy, {
      wagglePresets: [customPreset('one', 'One'), customPreset('two', 'Two')],
    })
    const legacyBefore = await readFile(legacy, 'utf-8')
    expect(await projectIds()).toEqual(['one', 'two'])

    // Before the migration: the delete is a first write, so it copies the legacy presets.
    await deletePiWaggleCustomPreset({ cwd: project, scope: 'project', presetId: 'one' })

    expect(await projectIds()).toEqual(['two'])
    expect(await readJson(getPiWaggleProjectSettingsPath(project))).toEqual({
      sequential: { presets: [expect.objectContaining({ id: 'two' })] },
    })

    // After it: the delete acts on the section.
    await deletePiWaggleCustomPreset({ cwd: project, scope: 'project', presetId: 'two' })

    expect(await projectIds()).toEqual([])
    expect(await readFile(legacy, 'utf-8')).toBe(legacyBefore)
  })

  it('restores a built-in the legacy file hides, before and after the migration', async () => {
    const legacy = getPiWaggleProjectPresetsPath(project)
    await writeJson(legacy, {
      wagglePresets: [customPreset('mine', 'Mine')],
      hiddenBuiltInPresetIds: ['debate', 'red-team'],
    })
    const legacyBefore = await readFile(legacy, 'utf-8')
    const hidden = async () =>
      hiddenBuiltInPresetsForUi(await loadPiWagglePresetLayers(project)).map(
        (entry) => entry.preset.id,
      )
    expect(await hidden()).toEqual(expect.arrayContaining(['debate', 'red-team']))
    expect(await shownIds()).not.toContain('debate')

    await restorePiWaggleBuiltInPreset({ cwd: project, scope: 'project', presetId: 'debate' })

    expect(await shownIds()).toContain('debate')
    expect(await shownIds()).not.toContain('red-team')
    expect(await readJson(getPiWaggleProjectSettingsPath(project))).toEqual({
      sequential: {
        presets: [expect.objectContaining({ id: 'mine' })],
        hiddenBuiltInPresetIds: ['red-team'],
      },
    })

    await restorePiWaggleBuiltInPreset({ cwd: project, scope: 'project', presetId: 'red-team' })

    expect(await hidden()).toEqual([])
    expect(await readFile(legacy, 'utf-8')).toBe(legacyBefore)
  })

  it('removes a legacy-only preset and restores a legacy-hidden built-in from the /waggle menu', async () => {
    await writeJson(getPiWaggleProjectPresetsPath(project), {
      wagglePresets: [customPreset('old', 'Old pair')],
      hiddenBuiltInPresetIds: ['debate'],
    })
    const choose = (action: string) => (title: string, options: string[]) => {
      if (title === 'Manage Waggle presets') return action
      const match = options.find(
        (option) => option.includes('(old)') || option.includes('(debate)'),
      )
      return match ?? 'Back'
    }
    let step = 0
    const actions = ['Delete preset…', 'Restore hidden presets…', 'Back']
    const { ctx, notices } = menuContext(project, (title, options) =>
      title === 'Manage Waggle presets' ? (actions[step++] ?? 'Back') : choose('')(title, options),
    )

    await managePresets({ ctx, editPreset: () => Promise.resolve() })

    expect(notices).toEqual(['Deleted Waggle preset: Old pair', 'Restored built-in preset: Debate'])
    expect(await projectIds()).toEqual([])
    expect(await shownIds()).toContain('debate')
  })

  it('migrates each scope on its own, and the user file is not touched by a project write', async () => {
    await writeJson(getPiWaggleUserPresetsPath(), { wagglePresets: [customPreset('u', 'U')] })
    await writeJson(getPiWaggleProjectPresetsPath(project), {
      wagglePresets: [customPreset('p', 'P')],
    })

    await savePiWagglePreset({ cwd: project, scope: 'project', preset: customPreset('q', 'Q') })

    const layers = await loadPiWagglePresetLayers(project)
    expect(ids(layers.projectPresets)).toEqual(['p', 'q'])
    expect(ids(layers.userPresets)).toEqual(['u'])
    await expect(readFile(getPiWaggleUserSettingsPath(), 'utf-8')).rejects.toThrow()
  })

  it('reads the legacy file only while the folder has no sequential section', async () => {
    const legacy = getPiWaggleProjectPresetsPath(project)
    const settings = getPiWaggleProjectSettingsPath(project)
    await writeJson(legacy, { wagglePresets: [customPreset('legacy', 'Legacy')] })

    expect(await projectIds()).toEqual(['legacy'])

    await writeJson(settings, { parallel: { lineups: [] } })
    expect(await projectIds()).toEqual(['legacy'])

    await writeJson(settings, { sequential: { presets: [customPreset('mine', 'Mine')] } })
    expect(await projectIds()).toEqual(['mine'])
    const merged = mergePiWagglePresetLayers(await loadPiWagglePresetLayers(project))
    expect(ids(merged.map((entry) => entry.preset))).not.toContain('legacy')
  })

  it('does not read the legacy file again once its presets were copied, so a later edit of it is ignored', async () => {
    const legacy = getPiWaggleProjectPresetsPath(project)
    await writeJson(legacy, { wagglePresets: [customPreset('one', 'One')] })
    await savePiWagglePreset({ cwd: project, scope: 'project', preset: customPreset('two', 'Two') })

    await writeJson(legacy, { wagglePresets: [customPreset('three', 'Three')] })

    expect(await projectIds()).toEqual(['one', 'two'])
  })

  it('keeps every other key and the parallel section through the migrating write', async () => {
    const settings = getPiWaggleProjectSettingsPath(project)
    await writeJson(settings, { $comment: 'mine', parallel: { lineups: [], defaultLineup: 'x' } })
    await writeJson(getPiWaggleProjectPresetsPath(project), {
      wagglePresets: [customPreset('one', 'One')],
      hiddenBuiltInPresetIds: ['debate'],
    })

    await deletePiWaggleCustomPreset({ cwd: project, scope: 'project', presetId: 'one' })

    expect(await readJson(settings)).toEqual({
      $comment: 'mine',
      parallel: { lineups: [], defaultLineup: 'x' },
      sequential: { presets: [], hiddenBuiltInPresetIds: ['debate'] },
    })
  })

  it('fails the migrating write when the legacy file cannot be read, and leaves waggle.json alone', async () => {
    const legacy = getPiWaggleProjectPresetsPath(project)
    await mkdir(dirname(legacy), { recursive: true })
    await writeFile(legacy, '{ nope', 'utf-8')

    await expect(
      savePiWagglePreset({ cwd: project, scope: 'project', preset: customPreset('a', 'A') }),
    ).rejects.toThrow()

    await expect(readFile(getPiWaggleProjectSettingsPath(project), 'utf-8')).rejects.toThrow()
    expect(await readFile(legacy, 'utf-8')).toBe('{ nope')
  })

  it('refuses a write while sequential is present and not an object', async () => {
    const settings = getPiWaggleProjectSettingsPath(project)
    for (const sequential of [[1], 'text', 7, null, true]) {
      await writeJson(settings, { sequential, parallel: { lineups: [] } })
      const before = await readFile(settings, 'utf-8')

      await expect(
        savePiWagglePreset({ cwd: project, scope: 'project', preset: customPreset('a', 'A') }),
      ).rejects.toThrow(/"sequential" is not an object/u)
      await expect(
        deletePiWaggleCustomPreset({ cwd: project, scope: 'project', presetId: 'a' }),
      ).rejects.toThrow(/not an object/u)

      expect(await readFile(settings, 'utf-8')).toBe(before)
    }
  })

  it('picks the section, else the legacy presets', () => {
    const legacy = { wagglePresets: [customPreset('l', 'L')], hiddenBuiltInPresetIds: ['debate'] }

    expect(piWaggleScopeData({}, legacy)).toBe(legacy)
    expect(piWaggleScopeData({ sequential: [] }, legacy)).toBe(legacy)
    expect(piWaggleScopeData({ sequential: {} }, legacy)).toEqual({
      wagglePresets: [],
      hiddenBuiltInPresetIds: [],
    })
  })
})
