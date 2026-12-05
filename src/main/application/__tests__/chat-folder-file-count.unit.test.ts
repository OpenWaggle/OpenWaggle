import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { countChatFolderFiles } from '../chat-folder-file-count'

let folder = ''

beforeEach(async () => {
  folder = await fs.mkdtemp(path.join(os.tmpdir(), 'ow-chat-folder-count-'))
})

afterEach(async () => {
  await fs.rm(folder, { recursive: true, force: true })
})

async function writeFiles(directory: string, count: number) {
  await fs.mkdir(directory, { recursive: true })
  for (let index = 0; index < count; index += 1) {
    await fs.writeFile(path.join(directory, `file-${String(index)}.txt`), '')
  }
}

describe('Counting the files in a Chat folder', () => {
  it('counts nothing in an empty folder', async () => {
    expect(await countChatFolderFiles(folder)).toEqual({ fileCount: 0, fileCountCapped: false })
  })

  it('stops at the limit and says there are more', async () => {
    await writeFiles(folder, 3)
    await writeFiles(path.join(folder, 'nested'), 3)

    expect(await countChatFolderFiles(folder, 4)).toEqual({ fileCount: 4, fileCountCapped: true })
    expect(await countChatFolderFiles(folder, 6)).toEqual({ fileCount: 6, fileCountCapped: false })
  })

  it('counts a link as a file without following it', async () => {
    const elsewhere = path.join(folder, '..', `${path.basename(folder)}-elsewhere`)
    await writeFiles(elsewhere, 5)
    await fs.symlink(elsewhere, path.join(folder, 'linked'))
    try {
      expect(await countChatFolderFiles(folder)).toEqual({ fileCount: 1, fileCountCapped: false })
    } finally {
      await fs.rm(elsewhere, { recursive: true, force: true })
    }
  })

  // Review of PR #580: one unreadable subfolder failed the whole count.
  it('counts the rest when a subfolder cannot be read', async () => {
    await writeFiles(folder, 2)
    await writeFiles(path.join(folder, 'open'), 1)
    const locked = path.join(folder, 'locked')
    await writeFiles(locked, 3)
    await fs.chmod(locked, 0o000)
    try {
      expect(await countChatFolderFiles(folder)).toEqual({ fileCount: 3, fileCountCapped: false })
    } finally {
      await fs.chmod(locked, 0o700)
    }
  })

  it('is null when the folder is gone', async () => {
    expect(await countChatFolderFiles(path.join(folder, 'gone'))).toBeNull()
  })
})
