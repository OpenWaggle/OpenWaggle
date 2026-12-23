import fs from 'node:fs/promises'
import path from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import {
  folderSyncUnsupported,
  fsyncPath,
  runPlatform,
  syncFile,
  syncFolder,
} from '../standalone-update-platform'
import {
  makeTemporaryDirectory,
  removeTemporaryDirectories,
} from './standalone-update.test-support'

afterEach(removeTemporaryDirectories)

describe('standalone update file system helpers (ADR 0095)', () => {
  it('fsyncs a file and a folder through the platform layer', async () => {
    const folder = await makeTemporaryDirectory('openwaggle-fsync-')
    const file = path.join(folder, 'marker.json')
    await fs.writeFile(file, '{}\n')

    await expect(runPlatform(fsyncPath(file))).resolves.toBeUndefined()
    await expect(runPlatform(fsyncPath(folder))).resolves.toBeUndefined()
  })

  it('fails when a file cannot be flushed, and skips only a folder flush the file system refuses', async () => {
    const folder = await makeTemporaryDirectory('openwaggle-fsync-')
    const missing = path.join(folder, 'missing')

    await expect(runPlatform(syncFile(missing))).rejects.toThrow()
    await expect(runPlatform(syncFolder(missing))).rejects.toThrow()
    await expect(runPlatform(syncFolder(folder))).resolves.toBeUndefined()
    for (const code of ['EINVAL', 'ENOTSUP', 'EISDIR']) {
      expect(folderSyncUnsupported({ cause: { code } }), code).toBe(true)
    }
    for (const code of ['EIO', 'ENOSPC', 'EROFS']) {
      expect(folderSyncUnsupported({ cause: { code } }), code).toBe(false)
    }
    expect(folderSyncUnsupported(new Error('EINVAL'))).toBe(false)
  })
})
