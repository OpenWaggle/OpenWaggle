import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { type ChatFolderListingLimits, listChatFolderFiles } from '../chat-folder-file-listing'

/*
 * How far the header's Files listing reads a Chat folder. Files alone did not bound it: a tree of
 * folders with no files in them was read to its end, and one folder was read whole and sorted
 * before the file limit applied.
 */

let folder = ''

beforeEach(async () => {
  folder = await fs.mkdtemp(path.join(os.tmpdir(), 'ow-chat-folder-listing-'))
})

afterEach(async () => {
  await fs.rm(folder, { recursive: true, force: true })
})

const SMALL: ChatFolderListingLimits = { files: 100, folders: 100, entriesPerFolder: 100 }

describe('Listing a Chat folder for the header', () => {
  it('stops after a number of folders when they hold no files, saying it did not finish', async () => {
    await fs.mkdir(path.join(folder, 'deep', ...Array.from({ length: 30 }, () => 'level')), {
      recursive: true,
    })
    await fs.writeFile(path.join(folder, 'brief.md'), '# Brief')
    await fs.writeFile(
      path.join(folder, 'deep', ...Array.from({ length: 30 }, () => 'level'), 'buried.md'),
      '',
    )

    const listing = await listChatFolderFiles(folder, [], { ...SMALL, folders: 10 })

    expect(listing).toEqual({
      addedByYou: [],
      madeHere: ['brief.md'],
      fileCount: 1,
      fileCountCapped: true,
    })
  })

  it('reads no more than its limit of one folder and says there are more', async () => {
    await fs.mkdir(path.join(folder, 'frames'))
    await Promise.all(
      Array.from({ length: 30 }, (_unused, index) =>
        fs.writeFile(
          path.join(folder, 'frames', `frame-${String(index).padStart(2, '0')}.png`),
          '',
        ),
      ),
    )

    const listing = await listChatFolderFiles(folder, [], { ...SMALL, entriesPerFolder: 12 })

    expect(listing.madeHere).toHaveLength(12)
    expect(listing).toMatchObject({ fileCount: 12, fileCountCapped: true })
  })

  it('counts hidden entries against the limit of one folder, though it never lists them', async () => {
    await Promise.all([
      ...Array.from({ length: 5 }, (_unused, index) =>
        fs.writeFile(path.join(folder, `.cache-${String(index)}`), ''),
      ),
      fs.writeFile(path.join(folder, 'plan.md'), ''),
      fs.writeFile(path.join(folder, 'video-brief.md'), ''),
    ])

    expect(await listChatFolderFiles(folder, [], { ...SMALL, entriesPerFolder: 7 })).toEqual({
      addedByYou: [],
      madeHere: ['plan.md', 'video-brief.md'],
      fileCount: 2,
      fileCountCapped: false,
    })
    expect(await listChatFolderFiles(folder, [], { ...SMALL, entriesPerFolder: 6 })).toMatchObject({
      fileCountCapped: true,
    })
  })

  it('lists a whole small folder by name with the attached copies first', async () => {
    await fs.mkdir(path.join(folder, 'videos'))
    await Promise.all([
      fs.writeFile(path.join(folder, 'video-brief.md'), ''),
      fs.writeFile(path.join(folder, 'campaign-plan.md'), ''),
      fs.writeFile(path.join(folder, 'videos', 'teaser.mp4'), ''),
    ])

    expect(await listChatFolderFiles(folder, ['video-brief.md'])).toEqual({
      addedByYou: ['video-brief.md'],
      madeHere: ['campaign-plan.md', 'videos/teaser.mp4'],
      fileCount: 3,
      fileCountCapped: false,
    })
  })

  it('lists nothing for a folder that is gone', async () => {
    expect(await listChatFolderFiles(path.join(folder, 'gone'), [])).toEqual({
      addedByYou: [],
      madeHere: [],
      fileCount: 0,
      fileCountCapped: false,
    })
  })
})
