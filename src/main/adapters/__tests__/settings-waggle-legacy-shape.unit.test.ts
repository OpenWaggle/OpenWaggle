import '../../install-node-platform-services'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const state = vi.hoisted(() => ({ homeDir: '', warn: vi.fn() }))

vi.mock(import('../platform/platform-info'), async (importOriginal) => ({
  ...(await importOriginal()),
  homeDirectory: () => state.homeDir,
}))
vi.mock('../../logger', () => ({
  createLogger: () => ({ warn: state.warn, info: vi.fn(), error: vi.fn(), debug: vi.fn() }),
}))

import { createPreset, runWithRepository } from './settings-waggle-presets-repository.test-support'

describe('SettingsWagglePresetsRepositoryLive: a legacy waggle-presets.json that is not an object', () => {
  let root = ''

  beforeEach(async () => {
    root = await fs.mkdtemp(path.join(os.tmpdir(), 'ow-waggle-legacy-shape-'))
    state.homeDir = path.join(root, 'home')
    state.warn.mockClear()
  })

  afterEach(() => fs.rm(root, { recursive: true, force: true }))

  it('holds no pairs and logs a warning that names the file, and the folder still lists', async () => {
    const legacy = path.join(state.homeDir, '.pi', 'agent', 'waggle-presets.json')
    await fs.mkdir(path.dirname(legacy), { recursive: true })
    await fs.writeFile(legacy, '[1, 2]', 'utf-8')
    const mine = path.join(state.homeDir, '.openwaggle', 'waggle.json')
    await fs.mkdir(path.dirname(mine), { recursive: true })
    await fs.writeFile(
      mine,
      JSON.stringify({ sequential: { presets: [createPreset({ id: 'a', name: 'Mine' })] } }),
      'utf-8',
    )

    const presets = await runWithRepository((repository) => repository.list(null))

    expect(presets.find((preset) => preset.id === 'a')?.name).toBe('Mine')
    expect(state.warn).toHaveBeenCalledWith(expect.any(String), { file: legacy })
  })
})
