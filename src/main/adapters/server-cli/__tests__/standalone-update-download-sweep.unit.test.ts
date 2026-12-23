import { existsSync, utimesSync } from 'node:fs'
import fs from 'node:fs/promises'
import path from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { DOWNLOAD_FOLDER_PREFIX, sweepStaleDownloadFolders } from '../standalone-update-platform'
import {
  makeTemporaryDirectory,
  removeTemporaryDirectories,
} from './standalone-update.test-support'

afterEach(removeTemporaryDirectories)

const HOUR_MS = 60 * 60 * 1_000
const SECONDS = 1_000

describe('stale update download folders (ADR 0095)', () => {
  it('removes this account’s download folders older than an hour, and nothing else', async () => {
    const temporary = await makeTemporaryDirectory('openwaggle-tmp-')
    const now = Date.now()
    const make = async (name: string, ageMs: number) => {
      const folder = path.join(temporary, name)
      await fs.mkdir(folder)
      await fs.writeFile(path.join(folder, 'openwaggle-host.tar.gz'), 'partial')
      const time = (now - ageMs) / SECONDS
      utimesSync(folder, time, time)
      return folder
    }
    const stale = await make(`${DOWNLOAD_FOLDER_PREFIX}abc`, 2 * HOUR_MS)
    const live = await make(`${DOWNLOAD_FOLDER_PREFIX}def`, HOUR_MS / 2)
    const other = await make('openwaggle-update-home-xyz', 2 * HOUR_MS)
    const target = await make('kept-target', 2 * HOUR_MS)
    await fs.symlink(target, path.join(temporary, `${DOWNLOAD_FOLDER_PREFIX}link`))

    const removed = await sweepStaleDownloadFolders(now, temporary)

    expect(removed).toEqual([`${DOWNLOAD_FOLDER_PREFIX}abc`])
    expect(existsSync(stale)).toBe(false)
    expect([live, other, target].every((folder) => existsSync(folder))).toBe(true)
    expect(existsSync(path.join(target, 'openwaggle-host.tar.gz'))).toBe(true)
  })

  it('leaves every folder alone when it belongs to another account, or the account is unknown', async () => {
    const temporary = await makeTemporaryDirectory('openwaggle-tmp-')
    const now = Date.now()
    const folder = path.join(temporary, `${DOWNLOAD_FOLDER_PREFIX}abc`)
    await fs.mkdir(folder)
    const time = (now - 2 * HOUR_MS) / SECONDS
    utimesSync(folder, time, time)
    const { uid } = await fs.stat(folder)

    expect(await sweepStaleDownloadFolders(now, temporary, uid + 1)).toEqual([])
    expect(await sweepStaleDownloadFolders(now, temporary, null)).toEqual([])
    expect(existsSync(folder)).toBe(true)
  })
})
