import fs from 'node:fs/promises'
import path from 'node:path'
import * as Effect from 'effect/Effect'
import * as FileSystem from 'effect/FileSystem'
import { describe, expect, it } from 'vitest'
import { runPlatformEffect } from '../../../platform/platform-services'
import { temporaryTestDirectory } from '../../../test-support/temporary-test-directory'
import { fileIdentityOf, fileIdentityText, sameFileIdentity } from '../file-identity'
import { openGuardedFile } from '../../protected-files/protected-files'

function platformStat(filePath: string) {
  return runPlatformEffect(FileSystem.FileSystem.use((platformFs) => platformFs.stat(filePath)))
}

describe('file identity', () => {
  it("reads a FileSystem stat in the numbers of Node's stat and a protected handle", async () => {
    const root = await temporaryTestDirectory('ow-file-identity-')
    const filePath = path.join(root, 'file.md')
    await fs.writeFile(filePath, 'text')
    const nodeStats = await fs.stat(filePath)

    const identity = fileIdentityOf(await platformStat(filePath))
    const handle = await openGuardedFile(filePath)
    try {
      expect(identity).toEqual({ device: nodeStats.dev, inode: nodeStats.ino })
      expect(sameFileIdentity(identity, await handle.status())).toBe(true)
      expect(fileIdentityText(identity)).toBe(`${nodeStats.dev}:${nodeStats.ino}`)
    } finally {
      await handle.close()
    }
  })

  it('tells two files apart', async () => {
    const root = await temporaryTestDirectory('ow-file-identity-')
    await Promise.all([
      fs.writeFile(path.join(root, 'a'), 'a'),
      fs.writeFile(path.join(root, 'b'), 'b'),
    ])
    const [left, right] = await runPlatformEffect(
      Effect.forEach(['a', 'b'], (name) =>
        FileSystem.FileSystem.use((platformFs) => platformFs.stat(path.join(root, name))),
      ),
    )
    if (!left || !right) throw new Error('missing stats')
    expect(sameFileIdentity(fileIdentityOf(left), fileIdentityOf(right))).toBe(false)
  })
})
