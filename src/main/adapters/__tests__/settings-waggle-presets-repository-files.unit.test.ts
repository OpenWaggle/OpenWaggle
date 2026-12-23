import '../../install-node-platform-services'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { WagglePresetId } from '@shared/types/brand'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const state = vi.hoisted(() => ({ homeDir: '' }))

vi.mock(import('../platform/platform-info'), async (importOriginal) => ({
  ...(await importOriginal()),
  homeDirectory: () => state.homeDir,
}))

import { createPreset, runWithRepository } from './settings-waggle-presets-repository.test-support'

describe('SettingsWagglePresetsRepositoryLive: waggle.json files', () => {
  let tmpRoot = ''
  let projectPath = ''

  beforeEach(async () => {
    tmpRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'ow-waggle-files-'))
    state.homeDir = path.join(tmpRoot, 'home')
    projectPath = path.join(tmpRoot, 'project')
    await fs.mkdir(projectPath, { recursive: true })
  })

  afterEach(async () => {
    await fs.rm(tmpRoot, { recursive: true, force: true })
  })

  const files = () => ({
    legacyUser: path.join(state.homeDir, '.pi', 'agent', 'waggle-presets.json'),
    piUser: path.join(state.homeDir, '.pi', 'agent', 'waggle.json'),
    user: path.join(state.homeDir, '.openwaggle', 'waggle.json'),
    legacyProject: path.join(projectPath, '.pi', 'waggle-presets.json'),
    piProject: path.join(projectPath, '.pi', 'waggle.json'),
    project: path.join(projectPath, '.openwaggle', 'waggle.json'),
  })

  async function seed(file: string, content: unknown) {
    await fs.mkdir(path.dirname(file), { recursive: true })
    await fs.writeFile(file, `${JSON.stringify(content)}\n`, 'utf-8')
  }

  const nameOf = async (id: string, project: string | null = projectPath) => {
    const presets = await runWithRepository((repository) => repository.list(project))
    return presets.find((preset) => preset.id === id)?.name
  }

  it('reads them lowest first: legacy, Pi, OpenWaggle, then the project', async () => {
    const at = files()
    await seed(at.legacyUser, { wagglePresets: [createPreset({ id: 'a', name: 'Legacy user' })] })
    await seed(at.piUser, {
      sequential: { presets: [createPreset({ id: 'a', name: 'Pi user' })] },
    })
    await seed(at.user, {
      sequential: { presets: [createPreset({ id: 'a', name: 'OpenWaggle user' })] },
    })
    await seed(at.legacyProject, {
      wagglePresets: [createPreset({ id: 'b', name: 'Legacy project' })],
    })
    await seed(at.piProject, {
      sequential: { presets: [createPreset({ id: 'b', name: 'Pi project' })] },
    })
    await seed(at.project, {
      sequential: { presets: [createPreset({ id: 'b', name: 'OpenWaggle project' })] },
    })
    await seed(at.legacyUser, {
      wagglePresets: [
        createPreset({ id: 'a', name: 'Legacy user' }),
        createPreset({ id: 'c', name: 'Legacy user over nothing' }),
        createPreset({ id: 'd', name: 'Legacy user, beaten by Pi project' }),
      ],
    })
    await seed(at.piProject, {
      sequential: {
        presets: [
          createPreset({ id: 'b', name: 'Pi project' }),
          createPreset({ id: 'd', name: 'Pi project over legacy user' }),
        ],
      },
    })

    expect(await nameOf('a')).toBe('OpenWaggle user')
    expect(await nameOf('b')).toBe('OpenWaggle project')
    expect(await nameOf('c')).toBe('Legacy user over nothing')
    expect(await nameOf('d')).toBe('Pi project over legacy user')
    // Outside the project only the user's three files count.
    expect(await nameOf('a', null)).toBe('OpenWaggle user')
    expect(await nameOf('b', null)).toBeUndefined()
  })

  it('lets a Pi project file beat the user OpenWaggle file, because a project beats global', async () => {
    const at = files()
    await seed(at.user, { sequential: { presets: [createPreset({ id: 'a', name: 'User' })] } })
    await seed(at.piProject, {
      sequential: { presets: [createPreset({ id: 'a', name: 'Pi project' })] },
    })

    expect(await nameOf('a')).toBe('Pi project')
  })

  it('does not merge two presets by name when their ids differ', async () => {
    const at = files()
    await seed(at.piUser, { sequential: { presets: [createPreset({ id: 'x', name: 'Same' })] } })
    await seed(at.user, { sequential: { presets: [createPreset({ id: 'y', name: 'Same' })] } })

    const presets = await runWithRepository((repository) => repository.list(null))

    expect(presets.filter((preset) => preset.name === 'Same')).toHaveLength(2)
  })

  it('hides a built-in preset hidden in any of the files', async () => {
    const at = files()
    await seed(at.piProject, { sequential: { presets: [], hiddenBuiltInPresetIds: ['debate'] } })
    await seed(at.legacyUser, { hiddenBuiltInPresetIds: ['red-team'] })

    const ids = (await runWithRepository((repository) => repository.list(projectPath))).map(
      (preset) => preset.id,
    )

    expect(ids).not.toContain('debate')
    expect(ids).not.toContain('red-team')
    expect(ids).toContain('code-review')
  })

  it('writes only the OpenWaggle file of the scope, leaving Pi and legacy files as they are', async () => {
    const at = files()
    await seed(at.legacyUser, { wagglePresets: [createPreset({ id: 'old', name: 'Old' })] })
    await seed(at.piUser, { sequential: { presets: [createPreset({ id: 'pi', name: 'Pi' })] } })
    await seed(at.legacyProject, { wagglePresets: [] })
    await seed(at.piProject, { sequential: { presets: [] }, parallel: { lineups: [] } })
    const before = await Promise.all(
      [at.legacyUser, at.piUser, at.legacyProject, at.piProject].map((file) =>
        fs.readFile(file, 'utf-8'),
      ),
    )

    await runWithRepository((repository) => repository.save(createPreset({ id: 'u', name: 'U' })))
    await runWithRepository((repository) =>
      repository.save(createPreset({ id: 'p', name: 'P' }), projectPath),
    )
    await runWithRepository((repository) =>
      repository.save(createPreset({ id: 'old', name: 'Old, edited' })),
    )

    const after = await Promise.all(
      [at.legacyUser, at.piUser, at.legacyProject, at.piProject].map((file) =>
        fs.readFile(file, 'utf-8'),
      ),
    )
    expect(after).toEqual(before)
    expect(await nameOf('old', null)).toBe('Old, edited')
    expect(JSON.parse(await fs.readFile(at.user, 'utf-8')).sequential.presets).toHaveLength(2)
    expect(JSON.parse(await fs.readFile(at.project, 'utf-8')).sequential.presets).toHaveLength(1)
  })

  it('deletes from the OpenWaggle file only, so a preset a legacy file holds shows again', async () => {
    const at = files()
    await seed(at.legacyUser, { wagglePresets: [createPreset({ id: 'old', name: 'Old' })] })
    await runWithRepository((repository) =>
      repository.save(createPreset({ id: 'old', name: 'Old, edited' })),
    )

    await runWithRepository((repository) => repository.delete(WagglePresetId('old')))

    expect(await nameOf('old', null)).toBe('Old')
  })

  it('still lists the other files when one of them is not JSON', async () => {
    const at = files()
    await seed(at.piUser, { sequential: { presets: [createPreset({ id: 'ok', name: 'Fine' })] } })
    await fs.mkdir(path.dirname(at.user), { recursive: true })
    await fs.writeFile(at.user, '{ nope', 'utf-8')

    expect(await nameOf('ok', null)).toBe('Fine')
    await expect(
      runWithRepository((repository) => repository.save(createPreset({ id: 'z', name: 'Z' }))),
    ).rejects.toThrow()
    expect(await fs.readFile(at.user, 'utf-8')).toBe('{ nope')
  })
})
