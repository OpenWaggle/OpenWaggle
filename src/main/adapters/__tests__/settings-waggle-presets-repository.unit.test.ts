import '../../install-node-platform-services'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { SupportedModelId, WagglePresetId } from '@shared/types/brand'
import type { WagglePreset } from '@shared/types/waggle'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const state = vi.hoisted(() => ({
  homeDir: '',
  userDataDir: '',
}))

vi.mock(import('../platform/platform-info'), async (importOriginal) => ({
  ...(await importOriginal()),
  homeDirectory: () => state.homeDir,
}))

vi.mock('electron', () => ({
  app: {
    getPath: () => state.userDataDir,
  },
}))

import { createPreset, runWithRepository } from './settings-waggle-presets-repository.test-support'

describe('SettingsWagglePresetsRepositoryLive', () => {
  let tmpRoot = ''
  let projectPath = ''

  beforeEach(async () => {
    tmpRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'ow-waggle-presets-'))
    state.homeDir = path.join(tmpRoot, 'home')
    state.userDataDir = path.join(tmpRoot, 'user-data')
    projectPath = path.join(tmpRoot, 'project')
    await fs.mkdir(projectPath, { recursive: true })
  })

  afterEach(async () => {
    await fs.rm(tmpRoot, { recursive: true, force: true })
  })

  it('lists built-in presets when no user or project presets exist', async () => {
    const presets = await runWithRepository((repository) => repository.list(projectPath))

    expect(presets.map((preset) => preset.id)).toContain(WagglePresetId('code-review'))
    expect(presets.map((preset) => preset.name)).toContain('Code Review')
  })

  it('suppresses hidden built-in presets from Pi-compatible user state', async () => {
    const userPresetPath = path.join(state.homeDir, '.pi', 'agent', 'waggle-presets.json')
    await fs.mkdir(path.dirname(userPresetPath), { recursive: true })
    await fs.writeFile(
      userPresetPath,
      `${JSON.stringify({ wagglePresets: [], hiddenBuiltInPresetIds: ['code-review'] })}\n`,
      'utf-8',
    )

    const presets = await runWithRepository((repository) => repository.list(null))

    expect(presets.map((preset) => preset.id)).not.toContain(WagglePresetId('code-review'))
  })

  it('keeps unrelated preset IDs distinct from built-in presets', async () => {
    const userPresetPath = path.join(state.homeDir, '.pi', 'agent', 'waggle-presets.json')
    await fs.mkdir(path.dirname(userPresetPath), { recursive: true })
    await fs.writeFile(
      userPresetPath,
      `${JSON.stringify({
        wagglePresets: [createPreset({ id: 'custom-code-review', name: 'Custom Override' })],
        hiddenBuiltInPresetIds: [],
      })}\n`,
      'utf-8',
    )

    const presets = await runWithRepository((repository) => repository.list(null))

    expect(presets.find((preset) => preset.id === WagglePresetId('code-review'))?.name).toBe(
      'Code Review',
    )
    expect(presets.find((preset) => preset.id === WagglePresetId('custom-code-review'))?.name).toBe(
      'Custom Override',
    )
  })

  it('migrates a preset saved with the legacy stop condition on read', async () => {
    const legacy = createPreset({ id: 'legacy-review', name: 'Legacy Review' })
    const userPresetPath = path.join(state.homeDir, '.pi', 'agent', 'waggle-presets.json')
    await fs.mkdir(path.dirname(userPresetPath), { recursive: true })
    await fs.writeFile(
      userPresetPath,
      `${JSON.stringify({
        wagglePresets: [
          {
            ...legacy,
            config: { ...legacy.config, stop: { primary: 'user-stop', maxTurnsSafety: 50 } },
          },
          {
            ...legacy,
            id: 'legacy-consensus',
            config: { ...legacy.config, stop: { primary: 'consensus', maxTurnsSafety: 6 } },
          },
        ],
      })}\n`,
      'utf-8',
    )

    const presets = await runWithRepository((repository) => repository.list(null))

    expect(presets.find((preset) => preset.id === legacy.id)?.config.stop).toEqual({
      stopEarlyOnAgreement: false,
      maxTurns: 20,
    })
    expect(
      presets.find((preset) => preset.id === WagglePresetId('legacy-consensus'))?.config.stop,
    ).toEqual({ stopEarlyOnAgreement: true, maxTurns: 6 })
  })

  it('preserves hidden built-in preset state when saving and deleting user presets', async () => {
    const userPresetPath = path.join(state.homeDir, '.openwaggle', 'waggle.json')
    await fs.mkdir(path.dirname(userPresetPath), { recursive: true })
    await fs.writeFile(
      userPresetPath,
      `${JSON.stringify({
        sequential: { presets: [], hiddenBuiltInPresetIds: ['code-review'] },
        parallel: { lineups: [], defaultLineup: 'keep-me' },
      })}\n`,
      'utf-8',
    )
    const globalPreset = createPreset({ id: 'custom-review', name: 'Global Review' })

    await runWithRepository((repository) => repository.save(globalPreset))
    await runWithRepository((repository) => repository.delete(globalPreset.id))

    const raw = JSON.parse(await fs.readFile(userPresetPath, 'utf-8'))
    expect(raw).toEqual({
      sequential: { presets: [], hiddenBuiltInPresetIds: ['code-review'] },
      parallel: { lineups: [], defaultLineup: 'keep-me' },
    })
  })

  it('rejects invalid presets instead of writing disappearing preset state', async () => {
    const userPresetPath = path.join(state.homeDir, '.openwaggle', 'waggle.json')
    const invalidPreset: WagglePreset = {
      ...createPreset({ id: 'invalid-models', name: 'Invalid Models' }),
      config: {
        ...createPreset({ id: 'invalid-models', name: 'Invalid Models' }).config,
        agents: [
          {
            ...createPreset({ id: 'invalid-models', name: 'Invalid Models' }).config.agents[0],
            model: SupportedModelId(''),
          },
          createPreset({ id: 'invalid-models', name: 'Invalid Models' }).config.agents[1],
        ],
      },
    }

    await expect(runWithRepository((repository) => repository.save(invalidPreset))).rejects.toThrow(
      'Invalid Waggle preset',
    )
    await expect(fs.readFile(userPresetPath, 'utf-8')).rejects.toMatchObject({ code: 'ENOENT' })
  })

  it('persists global presets in user data when no project path is provided', async () => {
    const globalPreset = createPreset({ id: 'custom-review', name: 'Global Review' })

    await runWithRepository((repository) => repository.save(globalPreset))
    const presets = await runWithRepository((repository) => repository.list(null))

    expect(presets.find((preset) => preset.id === globalPreset.id)?.name).toBe('Global Review')
  })

  it('persists project presets in .openwaggle/waggle.json, in the sequential section', async () => {
    const projectPreset = createPreset({ id: 'project-review', name: 'Project Review' })

    await runWithRepository((repository) => repository.save(projectPreset, projectPath))

    const raw = await fs.readFile(path.join(projectPath, '.openwaggle', 'waggle.json'), 'utf-8')
    expect(JSON.parse(raw)).toEqual({
      sequential: { presets: [expect.objectContaining({ name: 'Project Review' })] },
    })
    await expect(fs.access(path.join(projectPath, '.pi'))).rejects.toThrow()
  })

  it('prefers project presets over global presets with the same id', async () => {
    const globalPreset = createPreset({ id: 'shared-review', name: 'Global Review' })
    const projectPreset = createPreset({
      id: 'shared-review',
      name: 'Project Review',
      updatedAt: 200,
    })

    await runWithRepository((repository) => repository.save(globalPreset))
    await runWithRepository((repository) => repository.save(projectPreset, projectPath))

    const projectPresets = await runWithRepository((repository) => repository.list(projectPath))
    const globalPresets = await runWithRepository((repository) => repository.list(null))

    expect(projectPresets.find((preset) => preset.id === projectPreset.id)?.name).toBe(
      'Project Review',
    )
    expect(globalPresets.find((preset) => preset.id === globalPreset.id)?.name).toBe(
      'Global Review',
    )
    expect(projectPresets.filter((preset) => preset.id === projectPreset.id)).toHaveLength(1)
  })

  it('deletes presets from the requested scope only', async () => {
    const globalPreset = createPreset({ id: 'delete-review', name: 'Global Review' })
    const projectPreset = createPreset({ id: 'delete-review', name: 'Project Review' })

    await runWithRepository((repository) => repository.save(globalPreset))
    await runWithRepository((repository) => repository.save(projectPreset, projectPath))
    await runWithRepository((repository) => repository.delete(projectPreset.id, projectPath))

    const projectPresets = await runWithRepository((repository) => repository.list(projectPath))
    const globalPresets = await runWithRepository((repository) => repository.list(null))

    expect(projectPresets.find((preset) => preset.id === projectPreset.id)?.name).toBe(
      'Global Review',
    )
    expect(globalPresets.find((preset) => preset.id === globalPreset.id)?.name).toBe(
      'Global Review',
    )
  })
})
