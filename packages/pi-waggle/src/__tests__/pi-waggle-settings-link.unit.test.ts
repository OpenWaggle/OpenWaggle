import {
  chmod,
  lstat,
  mkdir,
  mkdtemp,
  readdir,
  readFile,
  readlink,
  rm,
  stat,
  symlink,
  writeFile,
} from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const state = vi.hoisted(() => ({ home: '' }))

vi.mock('node:os', async (importOriginal) => ({
  ...(await importOriginal<typeof import('node:os')>()),
  homedir: () => state.home,
}))

import { getPiWaggleProjectSettingsPath, getPiWaggleUserSettingsPath } from '../preset-storage.js'
import { savePiWagglePreset } from '../presets.js'
import { customPreset } from './pi-waggle-command-harness.js'

async function writeJson(filePath: string, value: unknown) {
  await mkdir(dirname(filePath), { recursive: true })
  await writeFile(filePath, JSON.stringify(value), 'utf-8')
}

async function readJson(filePath: string) {
  const parsed: unknown = JSON.parse(await readFile(filePath, 'utf-8'))
  return parsed
}

describe('pi-waggle writes a waggle.json that is a symbolic link or has a mode', () => {
  let root = ''

  beforeEach(async () => {
    root = await mkdtemp(join(tmpdir(), 'pi-waggle-link-'))
    state.home = join(root, 'home')
  })

  afterEach(() => rm(root, { recursive: true, force: true }))

  it('writes through a symbolic link to its real file, which keeps its mode', async () => {
    const real = join(root, 'dotfiles', 'waggle.json')
    await writeJson(real, { $comment: 'shared', sequential: { presets: [] } })
    await chmod(real, 0o600)
    const link = getPiWaggleUserSettingsPath()
    await mkdir(dirname(link), { recursive: true })
    await symlink(real, link)

    await savePiWagglePreset({ scope: 'user', preset: customPreset('mine', 'Mine') })

    expect((await lstat(link)).isSymbolicLink()).toBe(true)
    expect((await stat(real)).mode & 0o777).toBe(0o600)
    expect(await readJson(real)).toMatchObject({
      $comment: 'shared',
      sequential: { presets: [expect.objectContaining({ id: 'mine' })] },
    })
    // The temporary file was made beside the real file and is gone, in both folders.
    expect(await readdir(dirname(real))).toEqual(['waggle.json'])
    expect(await readdir(dirname(link))).toEqual(['waggle.json'])
  })

  it('creates a new waggle.json private to the person, in the user and the project folder', async () => {
    const project = join(root, 'project')
    await mkdir(project, { recursive: true })

    await savePiWagglePreset({ scope: 'user', preset: customPreset('mine', 'Mine') })
    await savePiWagglePreset({ cwd: project, scope: 'project', preset: customPreset('p', 'P') })

    expect((await stat(getPiWaggleUserSettingsPath())).mode & 0o777).toBe(0o600)
    expect((await stat(getPiWaggleProjectSettingsPath(project))).mode & 0o777).toBe(0o600)
  })

  it('creates the file a dangling link names private too', async () => {
    const link = getPiWaggleUserSettingsPath()
    const real = join(root, 'dotfiles', 'waggle.json')
    await mkdir(dirname(link), { recursive: true })
    await symlink(real, link)

    await savePiWagglePreset({ scope: 'user', preset: customPreset('mine', 'Mine') })

    expect((await stat(real)).mode & 0o777).toBe(0o600)
  })

  it('keeps the mode of a plain file', async () => {
    const file = getPiWaggleUserSettingsPath()
    await writeJson(file, { sequential: { presets: [] } })
    await chmod(file, 0o640)

    await savePiWagglePreset({ scope: 'user', preset: customPreset('mine', 'Mine') })

    expect((await stat(file)).mode & 0o777).toBe(0o640)
  })

  it('writes to the path a dangling link names, and keeps the link', async () => {
    const link = getPiWaggleUserSettingsPath()
    await mkdir(dirname(link), { recursive: true })
    // A relative target in a folder that does not exist yet, resolved from the link's folder.
    await symlink(join('..', '..', '..', 'dotfiles', 'pi', 'waggle.json'), link)
    const real = join(root, 'dotfiles', 'pi', 'waggle.json')

    await savePiWagglePreset({ scope: 'user', preset: customPreset('mine', 'Mine') })

    expect((await lstat(link)).isSymbolicLink()).toBe(true)
    expect(await readlink(link)).toBe(join('..', '..', '..', 'dotfiles', 'pi', 'waggle.json'))
    expect(await readJson(real)).toEqual({
      sequential: { presets: [expect.objectContaining({ id: 'mine' })] },
    })
    // Through the link the file reads the same, so a second save lands in the same file.
    await savePiWagglePreset({ scope: 'user', preset: customPreset('two', 'Two') })
    expect(await readJson(link)).toEqual(await readJson(real))
    expect(await readdir(dirname(real))).toEqual(['waggle.json'])
  })

  it('follows a chain of dangling links to the last path, and an absolute link as it is', async () => {
    const link = getPiWaggleUserSettingsPath()
    const middle = join(root, 'middle.json')
    const real = join(root, 'elsewhere', 'waggle.json')
    await mkdir(dirname(link), { recursive: true })
    await symlink(middle, link)
    await symlink(real, middle)

    await savePiWagglePreset({ scope: 'user', preset: customPreset('mine', 'Mine') })

    expect((await lstat(link)).isSymbolicLink()).toBe(true)
    expect((await lstat(middle)).isSymbolicLink()).toBe(true)
    expect((await lstat(real)).isFile()).toBe(true)
  })

  it('refuses a chain of links that loops, and leaves it as it is', async () => {
    const link = getPiWaggleUserSettingsPath()
    const other = join(root, 'other.json')
    await mkdir(dirname(link), { recursive: true })
    await symlink(other, link)
    await symlink(link, other)

    await expect(
      savePiWagglePreset({ scope: 'user', preset: customPreset('mine', 'Mine') }),
    ).rejects.toThrow()

    expect((await lstat(link)).isSymbolicLink()).toBe(true)
    expect((await lstat(other)).isSymbolicLink()).toBe(true)
  })
})
