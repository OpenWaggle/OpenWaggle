import { mkdir, mkdtemp, readdir, readFile, rm, stat, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

/** `renameError` is the code the rename fails with; empty lets it through. */
const state = vi.hoisted(() => ({ renameError: '' }))

vi.mock('node:fs/promises', async (importOriginal) => {
  const original = await importOriginal<typeof import('node:fs/promises')>()
  return {
    ...original,
    rename: (from: string, to: string) => {
      if (state.renameError === '') return original.rename(from, to)
      return Promise.reject(Object.assign(new Error('refused'), { code: state.renameError }))
    },
  }
})

import { type PiWaggleSettingsFields, updatePiWaggleSettingsFields } from '../preset-storage.js'

async function readJson(filePath: string) {
  const parsed: unknown = JSON.parse(await readFile(filePath, 'utf-8'))
  return parsed
}

describe('pi-waggle writes a waggle.json when the rename is refused, and queues by the real file', () => {
  let root = ''

  beforeEach(async () => {
    root = await mkdtemp(join(tmpdir(), 'pi-waggle-rename-'))
    state.renameError = ''
  })

  afterEach(() => rm(root, { recursive: true, force: true }))

  it.each(['EXDEV', 'EPERM', 'EBUSY'])(
    'writes in place when the rename fails with %s, keeps the mode, and leaves no temporary file',
    async (code) => {
      const file = join(root, 'waggle.json')
      await writeFile(file, JSON.stringify({ keep: 1 }), { mode: 0o640 })
      state.renameError = code

      await updatePiWaggleSettingsFields(file, (fields) => ({ ...fields, added: true }))

      expect(await readJson(file)).toEqual({ keep: 1, added: true })
      expect((await stat(file)).mode & 0o777).toBe(0o640)
      expect(await readdir(root)).toEqual(['waggle.json'])
    },
  )

  it('creates a new file privately in place when the rename fails', async () => {
    const file = join(root, 'new', 'waggle.json')
    state.renameError = 'EXDEV'

    await updatePiWaggleSettingsFields(file, () => ({ made: true }))

    expect(await readJson(file)).toEqual({ made: true })
    expect((await stat(file)).mode & 0o777).toBe(0o600)
    expect(await readdir(dirname(file))).toEqual(['waggle.json'])
  })

  it('fails on any other rename error and leaves the file as it was', async () => {
    const file = join(root, 'waggle.json')
    await writeFile(file, JSON.stringify({ keep: 1 }))
    state.renameError = 'EACCES'

    await expect(updatePiWaggleSettingsFields(file, () => ({ lost: true }))).rejects.toThrow()

    expect(await readJson(file)).toEqual({ keep: 1 })
    expect(await readdir(root)).toEqual(['waggle.json'])
  })

  it('serializes writes made through two paths to one real file, so no save is lost', async () => {
    const real = join(root, 'real', 'waggle.json')
    await mkdir(dirname(real), { recursive: true })
    await writeFile(real, JSON.stringify({ count: 0 }))
    const link = join(root, 'link.json')
    await symlink(real, link)
    const bump = (fields: PiWaggleSettingsFields) => ({
      ...fields,
      count: typeof fields.count === 'number' ? fields.count + 1 : 1,
    })

    await Promise.all(
      Array.from({ length: 12 }, (_value, index) =>
        updatePiWaggleSettingsFields(index % 2 === 0 ? link : real, bump),
      ),
    )

    expect(await readJson(real)).toEqual({ count: 12 })
  })
})
