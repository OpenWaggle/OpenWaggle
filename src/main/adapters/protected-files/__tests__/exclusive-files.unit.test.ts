import fs from 'node:fs/promises'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { temporaryTestDirectory } from '../../../test-support/temporary-test-directory'
import { createExclusiveFile } from '../exclusive-files'

const itPosix = process.platform === 'win32' ? it.skip : it

describe('exclusive files', () => {
  it('creates a file to read and write by position, flush and measure', async () => {
    const root = await temporaryTestDirectory('ow-exclusive-')
    const filePath = path.join(root, 'created')
    const file = await createExclusiveFile(filePath, 0o600)
    try {
      const bytes = new TextEncoder().encode('hello world')
      expect(await file.write(bytes, 6, 5, 0)).toBe(5)
      expect(await file.write(bytes, 0, 6, 5)).toBe(6)
      await file.sync()
      expect(await file.size()).toBe(11)
      const read = new Uint8Array(11)
      expect(await file.read(read, 0, 11, 0)).toBe(11)
      expect(new TextDecoder().decode(read)).toBe('worldhello ')
      const stats = await fs.stat(filePath, { bigint: true })
      expect(await file.exactIdentity()).toEqual({
        device: stats.dev,
        inode: stats.ino,
        birthtimeNs: stats.birthtimeNs,
      })
      expect(file.descriptor).toBeGreaterThan(2)
      if (process.platform !== 'win32') expect(Number(stats.mode) & 0o777).toBe(0o600)
    } finally {
      await file.close()
    }
  })

  it('refuses a path that is already there', async () => {
    const root = await temporaryTestDirectory('ow-exclusive-')
    const filePath = path.join(root, 'present')
    await fs.writeFile(filePath, 'kept')
    await expect(createExclusiveFile(filePath, 0o600)).rejects.toMatchObject({ code: 'EEXIST' })
    await expect(fs.readFile(filePath, 'utf8')).resolves.toBe('kept')
  })

  itPosix('refuses a link in its place, even a dangling one', async () => {
    const root = await temporaryTestDirectory('ow-exclusive-')
    const target = path.join(root, 'target')
    const link = path.join(root, 'link')
    await fs.symlink(target, link)
    await expect(createExclusiveFile(link, 0o600)).rejects.toMatchObject({ code: 'EEXIST' })
    await expect(fs.stat(target)).rejects.toMatchObject({ code: 'ENOENT' })
  })
})
