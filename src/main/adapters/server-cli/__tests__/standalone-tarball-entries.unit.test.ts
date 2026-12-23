import { execFile as execFileCallback } from 'node:child_process'
import { existsSync } from 'node:fs'
import fs from 'node:fs/promises'
import path from 'node:path'
import { promisify } from 'node:util'
import { afterEach, describe, expect, it } from 'vitest'
import { stageHostVersion } from '../standalone-host-versions'
import { tarballEntriesProblem } from '../standalone-tarball-entries'
import { runPlatform } from '../standalone-update-platform'
import { type CraftedEntry, writeCraftedTarball } from './crafted-tarball.test-support'
import {
  installHostVersion,
  liveServerSystem,
  makeTemporaryDirectory,
  removeTemporaryDirectories,
} from './standalone-update.test-support'

const execFile = promisify(execFileCallback)
const ROOT = 'openwaggle-host-1.1.0-linux-x64'
const TARBALL = `${ROOT}.tar.gz`

afterEach(removeTemporaryDirectories)

/** `tar -tzf` and `tar -tvzf` lines as GNU tar prints them. */
function gnuListing(entries: readonly (readonly [string, string])[]) {
  return {
    names: entries.map(([name]) => `${name}\n`).join(''),
    verbose: entries
      .map(
        ([name, line]) =>
          `${line.charAt(0)}rwxr-xr-x user/user 0 2025-01-01 00:00 ${name}${line.slice(1)}\n`,
      )
      .join(''),
  }
}

describe('standalone Host tarball entries (ADR 0095)', () => {
  it('accepts files, folders and links that stay inside the root, as GNU tar lists them', () => {
    const listing = gnuListing([
      [`${ROOT}/`, 'd'],
      [`${ROOT}/app/out/main/cli-boot.js`, '-'],
      [`${ROOT}/app/out/cli.js`, 'l -> main/cli-boot.js'],
      [`${ROOT}/bin/cli-boot.js`, `h link to ${ROOT}/app/out/main/cli-boot.js`],
    ])

    expect(tarballEntriesProblem({ ...listing, root: ROOT })).toBeUndefined()
  })

  it.each([
    ['an absolute name', [['/etc/passwd', '-']], 'is outside'],
    ['a .. component', [[`${ROOT}/../evil`, '-']], 'is outside'],
    ['an entry beside the root', [['other/file', '-']], 'is outside'],
    ['a symlink that climbs out', [[`${ROOT}/x`, 'l -> ../../evil']], 'links to ../../evil'],
    ['an absolute symlink', [[`${ROOT}/x`, 'l -> /etc/passwd']], 'links to /etc/passwd'],
    ['a hardlink outside the root', [[`${ROOT}/x`, 'h link to etc/passwd']], 'links to'],
    ['a named pipe', [[`${ROOT}/x`, 'p']], 'is not a file, folder or link'],
  ])('refuses %s', (_case, entries, message) => {
    const listing = gnuListing(entries.map(([name, line]) => [name ?? '', line ?? '']))

    expect(tarballEntriesProblem({ ...listing, root: ROOT })).toContain(message)
  })

  it('refuses a chain of links that each stay inside the root but together lead out', () => {
    // Each target resolves inside the root by name, yet on disk x/up is the root itself.
    const chain = gnuListing([
      [`${ROOT}/`, 'd'],
      [`${ROOT}/x/`, 'd'],
      [`${ROOT}/x/up`, 'l -> ..'],
      [`${ROOT}/y`, 'l -> x/up/..'],
      [`${ROOT}/z`, 'l -> y/..'],
      [`${ROOT}/w`, 'l -> z/..'],
      [`${ROOT}/w/ESCAPED`, '-'],
    ])

    expect(tarballEntriesProblem({ ...chain, root: ROOT })).toBe(
      `${ROOT}/y links to x/up/.., outside ${ROOT}/`,
    )
    const fileUnderLink = gnuListing([
      [`${ROOT}/`, 'd'],
      [`${ROOT}/w`, 'l -> sub'],
      [`${ROOT}/w/ESCAPED`, '-'],
    ])
    expect(tarballEntriesProblem({ ...fileUnderLink, root: ROOT })).toBe(
      `${ROOT}/w/ESCAPED sits under the link ${ROOT}/w`,
    )
    const hardlinkThroughLink = gnuListing([
      [`${ROOT}/`, 'd'],
      [`${ROOT}/w`, 'l -> sub'],
      [`${ROOT}/h`, `h link to ${ROOT}/w/file`],
    ])
    expect(tarballEntriesProblem({ ...hardlinkThroughLink, root: ROOT })).toContain('links to')
  })

  it('refuses a listing whose names and lines do not pair up', () => {
    expect(
      tarballEntriesProblem({ names: `${ROOT}/a\n${ROOT}/b\n`, verbose: '-rw a\n', root: ROOT }),
    ).toBe('its listing could not be read')
  })

  it('reads the listing this machine’s tar prints for links inside the root', async () => {
    const directory = await makeTemporaryDirectory('openwaggle-crafted-')
    const tarball = await writeCraftedTarball(directory, TARBALL, [
      { name: `${ROOT}/`, type: 'directory' },
      { name: `${ROOT}/a`, type: 'file', content: 'a' },
      { name: `${ROOT}/sub/`, type: 'directory' },
      { name: `${ROOT}/sub/l`, type: 'symlink', linkName: '../a' },
      { name: `${ROOT}/h`, type: 'hardlink', linkName: `${ROOT}/a` },
    ])
    const list = async (flags: string) =>
      (await execFile('env', ['LC_ALL=C', 'tar', flags, tarball])).stdout

    expect(
      tarballEntriesProblem({
        names: await list('-tzf'),
        verbose: await list('-tvzf'),
        root: ROOT,
      }),
    ).toBeUndefined()
  })

  it.each<[string, CraftedEntry]>([
    ['a .. name', { name: `${ROOT}/../../evil`, type: 'file', content: 'x' }],
    ['a symlink out of the root', { name: `${ROOT}/escape`, type: 'symlink', linkName: '../..' }],
    ['an absolute symlink', { name: `${ROOT}/escape`, type: 'symlink', linkName: '/tmp' }],
    [
      'a hardlink to an absolute path',
      { name: `${ROOT}/h`, type: 'hardlink', linkName: '/etc/hosts' },
    ],
  ])('extracts nothing from a tarball with %s', async (_case, hostile) => {
    const home = await makeTemporaryDirectory('openwaggle-home-')
    const hostRoot = path.join(home, 'host')
    await installHostVersion(hostRoot, '1.0.0')
    const tarball = await writeCraftedTarball(home, TARBALL, [
      { name: `${ROOT}/`, type: 'directory' },
      hostile,
    ])
    const { system } = await liveServerSystem({ home })

    await expect(
      runPlatform(
        stageHostVersion({ system, hostRoot, tarballPath: tarball, version: '1.1.0', arch: 'x64' }),
      ),
    ).rejects.toThrow(`Refusing to extract ${TARBALL}`)
    expect((await fs.readdir(hostRoot)).sort()).toEqual(['1.0.0', 'current'])
    expect(existsSync(path.join(home, 'evil'))).toBe(false)
  })
})
