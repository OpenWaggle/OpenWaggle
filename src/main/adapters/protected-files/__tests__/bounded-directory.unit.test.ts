import fs from 'node:fs/promises'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { temporaryTestDirectory } from '../../../test-support/temporary-test-directory'
import { readDirectoryEntriesUpTo } from '../bounded-directory'

describe('bounded directory read', () => {
  it('reads every entry of a folder within the bound, with its kind', async () => {
    const root = await temporaryTestDirectory('ow-bounded-')
    await fs.writeFile(path.join(root, 'a.txt'), 'a')
    await fs.mkdir(path.join(root, 'folder'))
    const read = await readDirectoryEntriesUpTo(root, 10)
    expect(read.truncated).toBe(false)
    expect(read.entries.toSorted((left, right) => left.name.localeCompare(right.name))).toEqual([
      { name: 'a.txt', kind: 'file' },
      { name: 'folder', kind: 'directory' },
    ])
  })

  it('stops at the bound and says more were left', async () => {
    const root = await temporaryTestDirectory('ow-bounded-')
    await Promise.all(
      Array.from({ length: 5 }, (_, index) => fs.writeFile(path.join(root, `${index}`), '')),
    )
    const read = await readDirectoryEntriesUpTo(root, 3)
    expect(read.entries).toHaveLength(3)
    expect(read.truncated).toBe(true)
    expect(await readDirectoryEntriesUpTo(root, 5)).toMatchObject({ truncated: false })
  })

  it("rejects with the system's error for a missing folder", async () => {
    const root = await temporaryTestDirectory('ow-bounded-')
    await expect(readDirectoryEntriesUpTo(path.join(root, 'gone'), 3)).rejects.toMatchObject({
      code: 'ENOENT',
    })
  })
})
