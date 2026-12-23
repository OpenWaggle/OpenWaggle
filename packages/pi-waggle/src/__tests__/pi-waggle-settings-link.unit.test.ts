import {
  chmod,
  lstat,
  mkdir,
  mkdtemp,
  readdir,
  readFile,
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

import { getPiWaggleUserSettingsPath } from '../preset-storage.js'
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

  it('keeps the mode of a plain file', async () => {
    const file = getPiWaggleUserSettingsPath()
    await writeJson(file, { sequential: { presets: [] } })
    await chmod(file, 0o640)

    await savePiWagglePreset({ scope: 'user', preset: customPreset('mine', 'Mine') })

    expect((await stat(file)).mode & 0o777).toBe(0o640)
  })
})
