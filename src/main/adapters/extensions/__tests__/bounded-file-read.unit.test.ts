import { spawnSync } from 'node:child_process'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { readBoundedFile } from '../bounded-file-read'

const MAX_BYTES = 8

let tmpRoot = ''

async function writeBytes(name: string, length: number) {
  const filePath = path.join(tmpRoot, name)
  await fs.writeFile(filePath, 'x'.repeat(length), 'utf-8')
  return filePath
}

describe('readBoundedFile', () => {
  beforeEach(async () => {
    tmpRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'openwaggle-bounded-read-'))
  })

  afterEach(async () => {
    if (tmpRoot) await fs.rm(tmpRoot, { recursive: true, force: true })
  })

  it('reads a file up to the limit', async () => {
    const read = await readBoundedFile(await writeBytes('exact', MAX_BYTES), MAX_BYTES)

    expect(read).toEqual({ kind: 'file', content: Buffer.from('x'.repeat(MAX_BYTES)) })
  })

  it('reports a file over the limit as oversized', async () => {
    const read = await readBoundedFile(await writeBytes('large', MAX_BYTES + 1), MAX_BYTES)

    expect(read).toEqual({ kind: 'oversized' })
  })

  it('reports a directory as not a file', async () => {
    expect(await readBoundedFile(tmpRoot, MAX_BYTES)).toEqual({ kind: 'not-file' })
  })

  // macOS and Linux: Windows has no O_NOFOLLOW, and creating links there needs a privilege.
  it.skipIf(process.platform === 'win32')(
    'refuses a symbolic link in place of the resolved file',
    async () => {
      const target = await writeBytes('target', 1)
      const link = path.join(tmpRoot, 'link')
      await fs.symlink(target, link)

      await expect(readBoundedFile(link, MAX_BYTES)).rejects.toMatchObject({ code: 'ELOOP' })
    },
  )

  // macOS and Linux: Windows has no named pipes in the file system.
  it.skipIf(process.platform === 'win32')(
    'answers a FIFO as not a file without blocking on it',
    async () => {
      const fifo = path.join(tmpRoot, 'fifo')
      expect(spawnSync('mkfifo', [fifo]).status).toBe(0)

      expect(await readBoundedFile(fifo, MAX_BYTES)).toEqual({ kind: 'not-file' })
    },
  )

  it('rejects when the file does not exist', async () => {
    await expect(readBoundedFile(path.join(tmpRoot, 'missing'), MAX_BYTES)).rejects.toMatchObject({
      code: 'ENOENT',
    })
  })
})
