import { fstatSync } from 'node:fs'
import fs from 'node:fs/promises'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { temporaryTestDirectory } from '../../../test-support/temporary-test-directory'
import { openExistingLockFile, openLockFile } from '../lock-files'

const PRIVATE_FILE_MODE = 0o600
const PERMISSION_BITS = 0o777

describe('lock files (ADR 0095)', () => {
  it('creates a private lock file, keeps what is in it, and closes its descriptor', async () => {
    const root = await temporaryTestDirectory('ow-lock-file-')
    const lockPath = path.join(root, '.update.lock')
    const created = await openLockFile(lockPath, PRIVATE_FILE_MODE)
    await created.close()
    expect((await fs.stat(lockPath)).mode & PERMISSION_BITS).toBe(PRIVATE_FILE_MODE)

    await fs.writeFile(lockPath, 'kept')
    const reopened = await openLockFile(lockPath, PRIVATE_FILE_MODE)
    const read = await openExistingLockFile(lockPath)
    expect(fstatSync(reopened.descriptor).ino).toBe(fstatSync(read.descriptor).ino)
    await Promise.all([reopened.close(), read.close()])
    expect(await fs.readFile(lockPath, 'utf8')).toBe('kept')
    expect(() => fstatSync(read.descriptor)).toThrow()
  })

  it('never follows a link, and opens no missing file to read', async () => {
    const root = await temporaryTestDirectory('ow-lock-file-')
    const target = path.join(root, 'elsewhere')
    await fs.writeFile(target, '')
    await fs.symlink(target, path.join(root, '.update.lock'))

    await expect(openLockFile(path.join(root, '.update.lock'), PRIVATE_FILE_MODE)).rejects.toThrow()
    await expect(openExistingLockFile(path.join(root, 'missing'))).rejects.toThrow()
  })
})
