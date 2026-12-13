import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { parse } from 'yaml'
import { prepareUpdateChannelMetadata } from '../prepare-update-channel-metadata'
import { SUPPORTED_PLATFORM_FLOOR } from '../supported-platform-floor'

const roots: string[] = []

afterEach(async () => {
  await Promise.all(roots.splice(0).map((root) => fs.rm(root, { recursive: true, force: true })))
})

async function fixture(name: string) {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'openwaggle-update-channel-'))
  roots.push(root)
  await fs.writeFile(path.join(root, name), 'version: 1.2.3\n')
  return root
}

// Directory order is the file system's and the runtime's: Bun does not list in name order.
async function directoryEntries(root: string) {
  return (await fs.readdir(root)).toSorted()
}

describe('update channel metadata', () => {
  it('gives every macOS feed the launch floor as a Darwin version electron-updater checks', async () => {
    const root = await fixture('beta-mac.yml')
    await prepareUpdateChannelMetadata({ directory: root, buildChannel: 'beta', platform: 'mac' })
    for (const name of ['beta-mac.yml', 'alpha-mac.yml']) {
      expect(parse(await fs.readFile(path.join(root, name), 'utf8'))).toEqual({
        version: '1.2.3',
        minimumSystemVersion: '22.0.0',
      })
    }
    // macOS 11 and later report a Darwin major nine above the macOS major.
    const [macosMajor] = SUPPORTED_PLATFORM_FLOOR.macos.launchVersion.split('.')
    expect(SUPPORTED_PLATFORM_FLOOR.macos.launchKernelVersion).toBe(
      `${String(Number(macosMajor) + 9)}.0.0`,
    )
  })

  it('refuses a macOS feed that already names a minimum system version', async () => {
    const root = await fixture('latest-mac.yml')
    await fs.appendFile(path.join(root, 'latest-mac.yml'), 'minimumSystemVersion: "21.0.0"\n')
    await expect(
      prepareUpdateChannelMetadata({ directory: root, buildChannel: 'stable', platform: 'mac' }),
    ).rejects.toThrow('already sets minimumSystemVersion')
  })

  it('leaves Linux and Windows feeds without a minimum system version', async () => {
    const root = await fixture('latest-linux.yml')
    await prepareUpdateChannelMetadata({
      directory: root,
      buildChannel: 'stable',
      platform: 'linux',
    })
    expect(await fs.readFile(path.join(root, 'latest-linux.yml'), 'utf8')).toBe('version: 1.2.3\n')
  })

  it('makes a stable release available to Stable, Beta, and Alpha users', async () => {
    const root = await fixture('latest-mac.yml')
    await expect(
      prepareUpdateChannelMetadata({ directory: root, buildChannel: 'stable', platform: 'mac' }),
    ).resolves.toEqual(['latest-mac.yml', 'beta-mac.yml', 'alpha-mac.yml'])
    expect(await directoryEntries(root)).toEqual([
      'alpha-mac.yml',
      'beta-mac.yml',
      'latest-mac.yml',
    ])
  })

  it('makes Beta releases available to Beta and Alpha users only', async () => {
    const root = await fixture('beta.yml')
    await expect(
      prepareUpdateChannelMetadata({ directory: root, buildChannel: 'beta', platform: 'windows' }),
    ).resolves.toEqual(['beta.yml', 'alpha.yml'])
    expect(await directoryEntries(root)).toEqual(['alpha.yml', 'beta.yml'])
  })

  it('makes RC releases available to Beta and Alpha users, never Stable', async () => {
    const root = await fixture('rc.yml')
    await expect(
      prepareUpdateChannelMetadata({ directory: root, buildChannel: 'rc', platform: 'windows' }),
    ).resolves.toEqual(['rc.yml', 'beta.yml', 'alpha.yml'])
    expect(await directoryEntries(root)).toEqual(['alpha.yml', 'beta.yml', 'rc.yml'])
  })

  it('keeps Alpha releases off the Stable and Beta feeds', async () => {
    const root = await fixture('alpha-linux.yml')
    await expect(
      prepareUpdateChannelMetadata({ directory: root, buildChannel: 'alpha', platform: 'linux' }),
    ).resolves.toEqual(['alpha-linux.yml'])
    expect(await directoryEntries(root)).toEqual(['alpha-linux.yml'])
  })
})
