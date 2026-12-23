import { mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises'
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

import { managePresets } from '../default-preset-management.js'
import {
  getOpenWaggleProjectSettingsPath,
  getOpenWaggleUserSettingsPath,
  getPiWaggleProjectPresetsPath,
  getPiWaggleProjectSettingsPath,
  getPiWaggleUserPresetsPath,
  getPiWaggleUserSettingsPath,
} from '../preset-storage.js'
import {
  hiddenBuiltInPresetsForUi,
  loadPiWagglePresetLayers,
  resolvedPresetsForUi,
  savePiWagglePreset,
} from '../presets.js'
import { customPreset } from './pi-waggle-command-harness.js'

async function writeJson(filePath: string, value: unknown) {
  await mkdir(dirname(filePath), { recursive: true })
  await writeFile(filePath, JSON.stringify(value), 'utf-8')
}

const at = (preset: ReturnType<typeof customPreset>, updatedAt: number, name = preset.name) => ({
  ...preset,
  name,
  updatedAt,
})

const ids = (presets: readonly { readonly id: string }[]) => presets.map((preset) => preset.id)

describe('pi-waggle reads the app’s waggle.json below its own files (ADR 0103)', () => {
  let root = ''
  let project = ''

  beforeEach(async () => {
    root = await mkdtemp(join(tmpdir(), 'pi-waggle-openwaggle-'))
    state.home = join(root, 'home')
    project = join(root, 'project')
    await mkdir(project, { recursive: true })
  })

  afterEach(() => rm(root, { recursive: true, force: true }))

  const projectNameOf = async (id: string) =>
    (await loadPiWagglePresetLayers(project)).projectPresets.find((preset) => preset.id === id)
      ?.name
  const userNameOf = async (id: string) =>
    (await loadPiWagglePresetLayers(project)).userPresets.find((preset) => preset.id === id)?.name

  it('shows a pair the app saved, in the user and the project scope, and the built-ins it hid', async () => {
    await writeJson(getOpenWaggleUserSettingsPath(), {
      sequential: { presets: [customPreset('mine', 'Mine')], hiddenBuiltInPresetIds: ['debate'] },
      parallel: { lineups: [] },
    })
    await writeJson(getOpenWaggleProjectSettingsPath(project), {
      sequential: { presets: [customPreset('team', 'Team')] },
    })

    const layers = await loadPiWagglePresetLayers(project)

    expect(ids(layers.userPresets)).toEqual(['mine'])
    expect(ids(layers.projectPresets)).toEqual(['team'])
    expect(layers.userHiddenBuiltInPresetIds).toEqual(['debate'])
    expect(hiddenBuiltInPresetsForUi(layers).map((entry) => entry.preset.id)).toEqual(['debate'])
    expect(resolvedPresetsForUi(layers).map((entry) => entry.preset.id)).not.toContain('debate')
  })

  it('shows the app’s edit of a pair that pi’s file holds too, and its other entries', async () => {
    await writeJson(getOpenWaggleUserSettingsPath(), {
      sequential: {
        presets: [at(customPreset('a', 'A'), 5, 'A by the app'), customPreset('b', 'B by the app')],
      },
    })
    await writeJson(getPiWaggleUserSettingsPath(), {
      sequential: { presets: [at(customPreset('a', 'A'), 3, 'A by pi')] },
    })

    expect(await userNameOf('a')).toBe('A by the app')
    expect(await userNameOf('b')).toBe('B by the app')
    expect(ids((await loadPiWagglePresetLayers(project)).userPresets).toSorted()).toEqual([
      'a',
      'b',
    ])
  })

  it('shows the app’s edit of a pair that only the legacy file held, in both scopes', async () => {
    await writeJson(getPiWaggleUserPresetsPath(), {
      wagglePresets: [at(customPreset('a', 'A'), 3, 'A, legacy')],
    })
    await writeJson(getOpenWaggleUserSettingsPath(), {
      sequential: { presets: [at(customPreset('a', 'A'), 8, 'A, edited in the app')] },
    })
    await writeJson(getPiWaggleProjectPresetsPath(project), {
      wagglePresets: [at(customPreset('p', 'P'), 3, 'P, legacy')],
    })
    await writeJson(getOpenWaggleProjectSettingsPath(project), {
      sequential: { presets: [at(customPreset('p', 'P'), 8, 'P, edited in the app')] },
    })

    expect(await userNameOf('a')).toBe('A, edited in the app')
    expect(await projectNameOf('p')).toBe('P, edited in the app')
  })

  it('shows pi’s own newer edit of a pair that the app’s file holds too', async () => {
    await writeJson(getOpenWaggleUserSettingsPath(), {
      sequential: { presets: [at(customPreset('a', 'A'), 3, 'A by the app')] },
    })
    await writeJson(getPiWaggleUserSettingsPath(), {
      sequential: { presets: [at(customPreset('a', 'A'), 5, 'A by pi')] },
    })

    expect(await userNameOf('a')).toBe('A by pi')
  })

  it('gives a tie to pi’s own file, and never lists an id twice', async () => {
    await writeJson(getOpenWaggleUserSettingsPath(), {
      sequential: { presets: [at(customPreset('a', 'A'), 4, 'A by the app')] },
    })
    await writeJson(getPiWaggleUserSettingsPath(), {
      sequential: { presets: [at(customPreset('a', 'A'), 4, 'A by pi')] },
    })

    expect(await userNameOf('a')).toBe('A by pi')
    expect(ids((await loadPiWagglePresetLayers(project)).userPresets)).toEqual(['a'])
  })

  it('keeps a project entry above a user one, whichever file holds each', async () => {
    await writeJson(getPiWaggleUserSettingsPath(), {
      sequential: { presets: [customPreset('a', 'Pi user')] },
    })
    await writeJson(getOpenWaggleProjectSettingsPath(project), {
      sequential: { presets: [customPreset('a', 'App project')] },
    })

    const resolved = resolvedPresetsForUi(await loadPiWagglePresetLayers(project))

    expect(resolved.find((entry) => entry.preset.id === 'a')).toMatchObject({
      scope: 'project',
      preset: { name: 'App project' },
    })
  })

  it('hides a pi entry, and a legacy one, that the app recorded as removed, while it is unchanged', async () => {
    await writeJson(getPiWaggleProjectSettingsPath(project), {
      sequential: {
        presets: [at(customPreset('gone', 'Gone'), 4), at(customPreset('kept', 'Kept'), 4)],
      },
    })
    await writeJson(getOpenWaggleProjectSettingsPath(project), {
      sequential: { presets: [], removed: [{ id: 'gone', fingerprint: 4 }] },
    })
    await writeJson(getPiWaggleUserSettingsPath(), {
      sequential: { presets: [at(customPreset('user-gone', 'User gone'), 7)] },
    })
    await writeJson(getOpenWaggleUserSettingsPath(), {
      sequential: { removed: [{ id: 'user-gone', fingerprint: 7 }] },
    })

    const layers = await loadPiWagglePresetLayers(project)

    expect(ids(layers.projectPresets)).toEqual(['kept'])
    expect(ids(layers.userPresets)).toEqual([])
  })

  it('hides a pair only the legacy file holds that the app deleted', async () => {
    await writeJson(getPiWaggleProjectPresetsPath(project), {
      wagglePresets: [at(customPreset('old', 'Old'), 2), at(customPreset('older', 'Older'), 2)],
    })
    await writeJson(getOpenWaggleProjectSettingsPath(project), {
      sequential: { removed: [{ id: 'old', fingerprint: 2 }] },
    })

    expect(ids((await loadPiWagglePresetLayers(project)).projectPresets)).toEqual(['older'])
  })

  it('shows pi’s own newer entry of a removed id, and what pi saves under it afterwards', async () => {
    await writeJson(getPiWaggleProjectSettingsPath(project), {
      sequential: { presets: [at(customPreset('a', 'A'), 9, 'A, edited in pi')] },
    })
    await writeJson(getOpenWaggleProjectSettingsPath(project), {
      sequential: { removed: [{ id: 'a', fingerprint: 4 }] },
    })
    expect(await projectNameOf('a')).toBe('A, edited in pi')

    await writeJson(getPiWaggleProjectSettingsPath(project), { sequential: { presets: [] } })
    await savePiWagglePreset({
      cwd: project,
      scope: 'project',
      preset: customPreset('a', 'A again'),
    })

    expect(await projectNameOf('a')).toBe('A again')
  })

  it('never writes the app’s file, whatever pi saves, and never creates it', async () => {
    const appFile = getOpenWaggleProjectSettingsPath(project)
    await savePiWagglePreset({ cwd: project, scope: 'project', preset: customPreset('a', 'A') })
    await expect(readFile(appFile, 'utf-8')).rejects.toThrow()
    await expect(readdir(join(state.home))).rejects.toThrow()

    const content = JSON.stringify({ sequential: { presets: [customPreset('b', 'B')] } })
    await mkdir(dirname(appFile), { recursive: true })
    await writeFile(appFile, content, 'utf-8')
    await savePiWagglePreset({ cwd: project, scope: 'project', preset: customPreset('c', 'C') })

    expect(await readFile(appFile, 'utf-8')).toBe(content)
  })

  it('still lists the other files when the app’s file is not JSON', async () => {
    await writeJson(getPiWaggleUserSettingsPath(), {
      sequential: { presets: [customPreset('ok', 'Fine')] },
    })
    const appFile = getOpenWaggleUserSettingsPath()
    await mkdir(dirname(appFile), { recursive: true })
    await writeFile(appFile, '{ nope', 'utf-8')

    expect(ids((await loadPiWagglePresetLayers(project)).userPresets)).toEqual(['ok'])
  })

  it('says so when a delete or a restore cannot reach what only the app’s file holds', async () => {
    await writeJson(getOpenWaggleProjectSettingsPath(project), {
      sequential: {
        presets: [customPreset('app-pair', 'App pair')],
        hiddenBuiltInPresetIds: ['debate'],
      },
    })
    const notices: string[] = []
    const answers = ['Delete preset…', 'Restore hidden presets…', 'Back']
    let step = 0
    const ctx = fromPartial<ExtensionCommandContext>({
      cwd: project,
      hasUI: true,
      ui: {
        select: (title: string, options: string[]) => {
          if (title === 'Manage Waggle presets') return Promise.resolve(answers[step++] ?? 'Back')
          return Promise.resolve(
            options.find((option) => option.includes('(app-pair)') || option.includes('(debate)')),
          )
        },
        confirm: () => Promise.resolve(true),
        notify: (message: string) => notices.push(message),
      },
    })

    await managePresets({ ctx, editPreset: () => Promise.resolve() })

    expect(notices).toEqual([
      expect.stringMatching(/^App pair is still listed: .*OpenWaggle app/u),
      expect.stringMatching(/^Debate is still hidden: .*OpenWaggle app/u),
    ])
    expect(ids((await loadPiWagglePresetLayers(project)).projectPresets)).toEqual(['app-pair'])
  })
})
