import { execFile as execFileCallback } from 'node:child_process'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { promisify } from 'node:util'
import { afterEach, describe, expect, it } from 'vitest'
import {
  discoverPackagedApps,
  parseFloorArguments,
  resolveFloorTargets,
} from '../native-platform-floor-targets'

const execFile = promisify(execFileCallback)

const temporaryRoots: string[] = []

afterEach(async () => {
  await Promise.all(
    temporaryRoots.splice(0).map((root) => fs.rm(root, { recursive: true, force: true })),
  )
})

async function dist(paths: readonly string[]) {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'native-floor-dist-'))
  temporaryRoots.push(root)
  for (const relative of paths) {
    const target = path.join(root, relative)
    if (relative.endsWith('/')) {
      await fs.mkdir(target, { recursive: true })
    } else {
      await fs.mkdir(path.dirname(target), { recursive: true })
      await fs.writeFile(target, '')
    }
  }
  return root
}

describe('parseFloorArguments', () => {
  it('defaults to the host platform and takes app paths', () => {
    expect(parseFloorArguments(['--', 'a.app'], 'darwin')).toEqual({
      platform: 'darwin',
      paths: ['a.app'],
    })
  })

  it('accepts an explicit platform, for checking another platform from a local extract', () => {
    expect(parseFloorArguments(['--platform', 'linux', 'root'], 'darwin')).toEqual({
      platform: 'linux',
      paths: ['root'],
    })
  })

  it('rejects platforms the guard does not know', () => {
    expect(() => parseFloorArguments([], 'freebsd')).toThrow(/Usage/u)
    expect(() => parseFloorArguments(['--platform'], 'linux')).toThrow(/Usage/u)
  })
})

describe('discoverPackagedApps', () => {
  it('finds both macOS app bundles electron-builder writes', async () => {
    const root = await dist(['mac/OpenWaggle.app/', 'mac-arm64/OpenWaggle.app/', 'openwaggle.dmg'])
    expect(await discoverPackagedApps('darwin', root)).toEqual([
      path.join(root, 'mac-arm64/OpenWaggle.app'),
      path.join(root, 'mac/OpenWaggle.app'),
    ])
  })

  it('inspects both AppImages and standalone Linux Host tarballs in dist', async () => {
    const root = await dist([
      'linux-unpacked/',
      'openwaggle-1.0.0-x86_64.AppImage',
      'openwaggle-host-1.0.0-linux-x64.tar.gz',
      'openwaggle-host-1.0.0-linux-arm64.tar.gz',
    ])
    expect(await discoverPackagedApps('linux', root)).toEqual([
      path.join(root, 'openwaggle-1.0.0-x86_64.AppImage'),
      path.join(root, 'openwaggle-host-1.0.0-linux-arm64.tar.gz'),
      path.join(root, 'openwaggle-host-1.0.0-linux-x64.tar.gz'),
    ])
  })

  it('finds the unpacked Windows app', async () => {
    const root = await dist(['win-unpacked/', 'openwaggle-1.0.0-x64.exe'])
    expect(await discoverPackagedApps('win32', root)).toEqual([path.join(root, 'win-unpacked')])
  })

  it('fails closed when nothing was packaged', async () => {
    const root = await dist([])
    await expect(discoverPackagedApps('linux', root)).rejects.toThrow(/No packaged linux app/u)
  })
})

describe('resolveFloorTargets (standalone Host tarballs)', () => {
  it('extracts a Host .tar.gz target and cleans up its temporary extract directory', async () => {
    const work = await dist(['openwaggle-host-1.0.0-linux-x64/app/standalone.json'])
    const tarballPath = path.join(work, 'openwaggle-host-1.0.0-linux-x64.tar.gz')
    await execFile('tar', ['-czf', tarballPath, '-C', work, 'openwaggle-host-1.0.0-linux-x64'])

    const targets = await resolveFloorTargets([tarballPath], 'darwin')
    expect(targets).toHaveLength(1)
    const [target] = targets
    try {
      expect(target?.kind).toBe('host-tarball')
      expect(target?.platform).toBe('linux')
      expect(target?.root.endsWith('/openwaggle-host-1.0.0-linux-x64')).toBe(true)
      const markerStat = await fs.stat(path.join(target?.root ?? '', 'app', 'standalone.json'))
      expect(markerStat.isFile()).toBe(true)
    } finally {
      await target?.cleanup?.()
    }
    await expect(fs.access(target?.root ?? '')).rejects.toThrow()
  })

  it('removes the targets it already extracted when a later one fails', async () => {
    const work = await dist([
      'openwaggle-host-1.0.0-linux-x64/app/standalone.json',
      'two-roots/first/app/standalone.json',
      'two-roots/second/app/standalone.json',
    ])
    const goodTarball = path.join(work, 'openwaggle-host-1.0.0-linux-x64.tar.gz')
    await execFile('tar', ['-czf', goodTarball, '-C', work, 'openwaggle-host-1.0.0-linux-x64'])
    const badTarball = path.join(work, 'openwaggle-host-1.0.0-linux-arm64.tar.gz')
    await execFile('tar', [
      '-czf',
      badTarball,
      '-C',
      path.join(work, 'two-roots'),
      'first',
      'second',
    ])
    const extractDirectories = async () =>
      (await fs.readdir(os.tmpdir())).filter((name) => name.startsWith('openwaggle-host-floor-'))
    const before = await extractDirectories()

    await expect(resolveFloorTargets([goodTarball, badTarball], 'darwin')).rejects.toThrow(
      /one top-level directory; found 2/u,
    )
    // The first tarball's extract went with the error: the caller never got its cleanup.
    expect(await extractDirectories()).toEqual(before)
  })

  it('detects an already-extracted standalone Host directory from app/standalone.json', async () => {
    const extracted = await dist(['app/standalone.json'])
    const targets = await resolveFloorTargets([extracted], 'darwin')
    expect(targets).toEqual([
      {
        root: path.resolve(extracted),
        platform: 'linux',
        kind: 'host-tarball',
      },
    ])
  })
})
