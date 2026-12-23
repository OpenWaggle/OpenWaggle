import '../../install-node-platform-services'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const state = vi.hoisted(() => ({ homeDir: '' }))

vi.mock(import('../platform/platform-info'), async (importOriginal) => ({
  ...(await importOriginal()),
  homeDirectory: () => state.homeDir,
}))

import { createPreset, runWithRepository } from './settings-waggle-presets-repository.test-support'

describe('the app keeps the createdAt of a pair it edits', () => {
  let root = ''
  let project = ''

  beforeEach(async () => {
    root = await fs.mkdtemp(path.join(os.tmpdir(), 'ow-waggle-created-at-'))
    state.homeDir = path.join(root, 'home')
    project = path.join(root, 'project')
    await fs.mkdir(project, { recursive: true })
  })

  afterEach(() => fs.rm(root, { recursive: true, force: true }))

  it('keeps it for a pair that only a pi file held', async () => {
    const piFile = path.join(project, '.pi', 'waggle.json')
    await fs.mkdir(path.dirname(piFile), { recursive: true })
    await fs.writeFile(
      piFile,
      JSON.stringify({ sequential: { presets: [createPreset({ id: 'pi', name: 'Pi pair' })] } }),
    )
    const listed = (await runWithRepository((repository) => repository.list(project))).find(
      (preset) => preset.id === 'pi',
    )
    if (!listed) throw new Error('The pi pair is not listed.')

    const saved = await runWithRepository((repository) =>
      repository.save({ ...listed, name: 'Pi pair, edited' }, project),
    )

    expect(saved.createdAt).toBe(listed.createdAt)
  })
})
