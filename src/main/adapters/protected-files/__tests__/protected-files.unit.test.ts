import { execFileSync } from 'node:child_process'
import { createReadStream } from 'node:fs'
import fs from 'node:fs/promises'
import path from 'node:path'
import { describe, expect, it, vi } from 'vitest'
import { temporaryTestDirectory } from '../../../test-support/temporary-test-directory'
import {
  closeDescriptor,
  linkExactIdentity,
  linkStatus,
  openGuardedFile,
  openPinnedDirectory,
  openOwnedDescriptor,
  openReadDescriptor,
  pinnedDirectoriesSupported,
} from '../protected-files'

const itPosix = process.platform === 'win32' ? it.skip : it

describe('protected files', () => {
  itPosix('pins a directory and refuses a link in its place', async () => {
    expect(pinnedDirectoriesSupported()).toBe(true)
    const root = await temporaryTestDirectory('ow-protected-')
    const directory = path.join(root, 'real')
    await fs.mkdir(directory)
    await fs.symlink(directory, path.join(root, 'link'))

    const pinned = await openPinnedDirectory(directory)
    try {
      const status = await pinned.status()
      const stats = await fs.stat(directory)
      expect(status).toMatchObject({ kind: 'directory', device: stats.dev, inode: stats.ino })
      await pinned.chmod(0o700)
      expect((await fs.stat(directory)).mode & 0o777).toBe(0o700)
      const exact = await pinned.exactIdentity()
      const exactStats = await fs.stat(directory, { bigint: true })
      expect(exact).toEqual({
        device: exactStats.dev,
        inode: exactStats.ino,
        birthtimeNs: exactStats.birthtimeNs,
      })
    } finally {
      await pinned.close()
    }
    await expect(openPinnedDirectory(path.join(root, 'link'))).rejects.toMatchObject({
      code: expect.stringMatching(/^(ELOOP|ENOTDIR)$/u),
    })
    await fs.writeFile(path.join(root, 'file'), '')
    await expect(openPinnedDirectory(path.join(root, 'file'))).rejects.toMatchObject({
      code: 'ENOTDIR',
    })
  })

  itPosix('reads a regular file, refuses a link and does not block on a FIFO', async () => {
    const root = await temporaryTestDirectory('ow-protected-')
    const file = path.join(root, 'secret')
    await fs.writeFile(file, 'abc')
    await fs.symlink(file, path.join(root, 'link'))
    execFileSync('mkfifo', [path.join(root, 'fifo')])

    const guarded = await openGuardedFile(file)
    try {
      const status = await guarded.status()
      expect(status).toMatchObject({ kind: 'file', size: 3 })
      expect(status).toEqual(await linkStatus(file))
      const buffer = new Uint8Array(8)
      expect(await guarded.read(buffer, 0, 8, 0)).toBe(3)
      expect(new TextDecoder().decode(buffer.subarray(0, 3))).toBe('abc')
    } finally {
      await guarded.close()
    }
    await expect(openGuardedFile(path.join(root, 'link'))).rejects.toMatchObject({
      code: 'ELOOP',
    })
    const fifo = await openGuardedFile(path.join(root, 'fifo'))
    expect((await fifo.status()).kind).toBe('other')
    await fifo.close()
    expect((await linkStatus(path.join(root, 'link'))).kind).toBe('symbolic-link')
  })

  it('opens a descriptor to hand a child', async () => {
    const root = await temporaryTestDirectory('ow-protected-')
    const file = path.join(root, 'source')
    await fs.writeFile(file, 'content')
    const opened = await openReadDescriptor(file)
    try {
      expect(opened.descriptor).toBeGreaterThan(2)
    } finally {
      await opened.close()
    }
  })

  it('hands over a bare descriptor that a stream takes over and closes', async () => {
    const root = await temporaryTestDirectory('ow-protected-')
    const file = path.join(root, 'source')
    await fs.writeFile(file, 'content')
    const stream = createReadStream('', { fd: openOwnedDescriptor(file, 'read') })

    const chunks: Buffer[] = []
    for await (const chunk of stream) chunks.push(Buffer.from(chunk))

    expect(Buffer.concat(chunks).toString('utf8')).toBe('content')
    await vi.waitFor(() => expect(stream.closed).toBe(true))
  })

  it('opens a descriptor to write, creating the file, and closes one no stream took', async () => {
    const root = await temporaryTestDirectory('ow-protected-')
    const file = path.join(root, 'created')

    closeDescriptor(openOwnedDescriptor(file, 'write'))

    await expect(fs.readFile(file, 'utf8')).resolves.toBe('')
  })

  itPosix('reads the exact identity of a path without following or opening it', async () => {
    const root = await temporaryTestDirectory('ow-protected-')
    const directory = path.join(root, 'real')
    await fs.mkdir(directory)
    await fs.symlink(directory, path.join(root, 'link'))
    const stats = await fs.lstat(directory, { bigint: true })
    await fs.chmod(directory, 0o000)
    try {
      // No permission on the folder itself is needed, where opening it would be refused.
      expect(await linkExactIdentity(directory)).toEqual({
        kind: 'directory',
        device: stats.dev,
        inode: stats.ino,
        birthtimeNs: stats.birthtimeNs,
      })
    } finally {
      await fs.chmod(directory, 0o700)
    }
    const link = await fs.lstat(path.join(root, 'link'), { bigint: true })
    expect(await linkExactIdentity(path.join(root, 'link'))).toMatchObject({
      kind: 'symbolic-link',
      inode: link.ino,
    })
    await expect(linkExactIdentity(path.join(root, 'missing'))).rejects.toMatchObject({
      code: 'ENOENT',
    })
  })
})
