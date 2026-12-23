import fs from 'node:fs/promises'
import path from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { fsyncPath, runPlatform } from '../standalone-update-platform'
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
})
