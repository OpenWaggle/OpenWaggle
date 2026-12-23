import fs from 'node:fs/promises'
import path from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import {
  pointCurrentAt,
  pruneHostVersions,
  readCurrentHostVersion,
  stageHostVersion,
} from '../standalone-host-versions'
import { runPlatform } from '../standalone-update-platform'
import {
  installHostVersion,
  liveServerSystem,
  makeHostTarball,
  makeTemporaryDirectory,
  removeTemporaryDirectories,
} from './standalone-update.test-support'

afterEach(removeTemporaryDirectories)

async function liveSystem() {
  return (await liveServerSystem({ home: await makeTemporaryDirectory('openwaggle-home-') })).system
}

describe('standalone Host version folders (ADR 0095)', () => {
  it('extracts a release beside the current one, then moves current to it atomically', async () => {
    const hostRoot = await makeTemporaryDirectory('openwaggle-host-root-')
    await installHostVersion(hostRoot, '1.0.0')
    const tarball = await makeHostTarball({ version: '1.1.0' })

    const staged = await runPlatform(
      stageHostVersion({
        system: await liveSystem(),
        hostRoot,
        tarballPath: tarball.tarballPath,
        version: '1.1.0',
        arch: 'x64',
      }),
    )

    expect(staged).toBe(path.join(hostRoot, '1.1.0'))
    expect(await fs.readlink(path.join(hostRoot, 'current'))).toBe('1.0.0')
    await runPlatform(pointCurrentAt(hostRoot, '1.1.0'))
    expect(await fs.readlink(path.join(hostRoot, 'current'))).toBe('1.1.0')
    expect(await runPlatform(readCurrentHostVersion(hostRoot))).toEqual({
      name: '1.1.0',
      version: '1.1.0',
      arch: 'x64',
    })
    expect((await fs.readdir(hostRoot)).sort()).toEqual(['1.0.0', '1.1.0', 'current'])
  })

  it.each([
    [
      'a launcher that is not executable',
      { version: '1.1.0', launcherMode: 0o644 },
      'bin/openwaggle',
    ],
    [
      'a layout of another version',
      { version: '1.1.0', layoutVersion: '1.0.9' },
      'names version 1.0.9',
    ],
    ['another architecture', { version: '1.1.0', arch: 'arm64' }, 'Nothing was installed'],
  ])('refuses %s and leaves no folder behind', async (_case, input, message) => {
    const hostRoot = await makeTemporaryDirectory('openwaggle-host-root-')
    await installHostVersion(hostRoot, '1.0.0')
    const tarball = await makeHostTarball(input)

    await expect(
      runPlatform(
        stageHostVersion({
          system: await liveSystem(),
          hostRoot,
          tarballPath: tarball.tarballPath,
          version: '1.1.0',
          arch: 'x64',
        }),
      ),
    ).rejects.toThrow(message)
    expect((await fs.readdir(hostRoot)).sort()).toEqual(['1.0.0', 'current'])
  })

  it('never stages a version that is a path, so nothing outside the Host root is replaced', async () => {
    const home = await makeTemporaryDirectory('openwaggle-home-')
    const hostRoot = path.join(home, 'host')
    await installHostVersion(hostRoot, '1.0.0')
    await fs.writeFile(path.join(home, 'keep'), 'kept')
    const tarball = await makeHostTarball({ version: '1.1.0' })

    await expect(
      runPlatform(
        stageHostVersion({
          system: await liveSystem(),
          hostRoot,
          tarballPath: tarball.tarballPath,
          version: '../keep',
          arch: 'x64',
        }),
      ),
    ).rejects.toThrow('is not a release version')
    expect(await fs.readFile(path.join(home, 'keep'), 'utf8')).toBe('kept')
  })

  it('keeps the current, previous and running versions and prunes the rest', async () => {
    const hostRoot = await makeTemporaryDirectory('openwaggle-host-root-')
    for (const version of ['0.9.0', '1.0.0', '1.0.1-beta.2', '1.1.0', '1.2.0']) {
      await fs.mkdir(path.join(hostRoot, version))
    }
    await fs.mkdir(path.join(hostRoot, '.update-leftover'))
    await fs.mkdir(path.join(hostRoot, 'notes'))
    await fs.symlink('1.2.0', path.join(hostRoot, 'current'))

    const removed = await runPlatform(pruneHostVersions(hostRoot, ['1.2.0', '1.1.0', '0.9.0']))

    expect(removed.sort()).toEqual(['1.0.0', '1.0.1-beta.2'])
    expect((await fs.readdir(hostRoot)).sort()).toEqual([
      '.update-leftover',
      '0.9.0',
      '1.1.0',
      '1.2.0',
      'current',
      'notes',
    ])
  })

  it('never prunes the version current names now, even when someone else moved it', async () => {
    const hostRoot = await makeTemporaryDirectory('openwaggle-host-root-')
    for (const version of ['0.9.0', '1.0.0', '1.1.0', '1.2.0']) {
      await fs.mkdir(path.join(hostRoot, version))
    }
    // The update installed 1.2.0 from 1.1.0, but install.sh has since moved current to 0.9.0.
    await fs.symlink('0.9.0', path.join(hostRoot, 'current'))

    const removed = await runPlatform(pruneHostVersions(hostRoot, ['1.2.0', '1.1.0']))

    expect(removed).toEqual(['1.0.0'])
    expect((await fs.readdir(hostRoot)).sort()).toEqual(['0.9.0', '1.1.0', '1.2.0', 'current'])
  })
})
