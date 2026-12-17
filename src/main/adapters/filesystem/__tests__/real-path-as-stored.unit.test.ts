import { realpathSync } from 'node:fs'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import * as NodePath from '@effect/platform-node/NodePath'
import * as ByteSize from 'effect/ByteSize'
import * as Effect from 'effect/Effect'
import * as FileSystem from 'effect/FileSystem'
import * as Layer from 'effect/Layer'
import * as Option from 'effect/Option'
import * as PlatformError from 'effect/PlatformError'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { runPlatformEffect } from '../../../platform/platform-services'
import { realPathAsStored } from '../real-path-as-stored'

const platform = vi.hoisted(() => {
  const state: { name: NodeJS.Platform } = { name: 'darwin' }
  return state
})

vi.mock(import('../../platform/platform-info'), async (importOriginal) => ({
  ...(await importOriginal()),
  osPlatform: () => platform.name,
}))

afterEach(() => {
  platform.name = process.platform
})

/** Long before any test runs: a folder modified then is settled. */
const SETTLED_AT = 1_000

type Node =
  | { readonly type: 'Directory'; readonly modifiedAt: number; readonly mode?: number }
  | { readonly type: 'File' }
  | { readonly type: 'SymbolicLink'; readonly target: string }

/**
 * An in-memory macOS-like volume: paths are stored in one case and looked up in any case. It
 * counts what each call reads.
 */
class FakeVolume {
  readonly nodes = new Map<string, Node>([['/', { type: 'Directory', modifiedAt: SETTLED_AT }]])
  readonly calls = { stat: 0, lstat: 0, readDirectory: 0, readLink: 0, realPath: 0 }

  add(stored: string, node: Node = { type: 'Directory', modifiedAt: SETTLED_AT }) {
    this.nodes.set(stored, node)
    return this
  }

  layer() {
    const missing = (method: string, filePath: string) =>
      PlatformError.systemError({
        _tag: 'NotFound',
        module: 'FileSystem',
        method,
        pathOrDescriptor: filePath,
      })
    const find = (filePath: string) => {
      const lower = filePath.toLowerCase()
      return [...this.nodes].find(([stored]) => stored.toLowerCase() === lower)?.[1]
    }
    const info = (node: Node) => {
      const answer: FileSystem.File.Info = {
        type: node.type,
        mtime: node.type === 'Directory' ? Option.some(new Date(node.modifiedAt)) : Option.none(),
        atime: Option.none(),
        birthtime: Option.none(),
        dev: 1n,
        ino: Option.none(),
        mode: node.type === 'Directory' ? (node.mode ?? 0o755) : 0o644,
        nlink: Option.none(),
        uid: Option.none(),
        gid: Option.none(),
        rdev: Option.none(),
        size: ByteSize.bytes(0),
        blksize: Option.none(),
        blocks: Option.none(),
      }
      return answer
    }
    const lookUp = (method: string, filePath: string) => {
      const node = find(filePath)
      return node ? Effect.succeed(node) : Effect.fail(missing(method, filePath))
    }
    return Layer.mergeAll(
      FileSystem.layerNoop({
        stat: (filePath) => {
          this.calls.stat += 1
          return Effect.map(lookUp('stat', filePath), info)
        },
        lstat: (filePath) => {
          this.calls.lstat += 1
          return Effect.map(lookUp('lstat', filePath), info)
        },
        readLink: (filePath) => {
          this.calls.readLink += 1
          return Effect.flatMap(lookUp('readLink', filePath), (node) =>
            node.type === 'SymbolicLink'
              ? Effect.succeed(node.target)
              : Effect.fail(missing('readLink', filePath)),
          )
        },
        readDirectory: (folder) => {
          this.calls.readDirectory += 1
          const prefix = folder === '/' ? '/' : `${folder}/`
          return Effect.succeed(
            [...this.nodes.keys()]
              .filter((stored) => stored.startsWith(prefix) && stored !== '/')
              .map((stored) => stored.slice(prefix.length))
              .filter((name) => name.length > 0 && !name.includes('/')),
          )
        },
        realPath: (filePath) => {
          this.calls.realPath += 1
          return Effect.succeed(filePath)
        },
      }),
      NodePath.layerPosix,
    )
  }
}

function resolveOn(volume: FakeVolume) {
  const layer = volume.layer()
  return (input: string) => Effect.runPromise(realPathAsStored(input).pipe(Effect.provide(layer)))
}

describe('realPathAsStored on a macOS volume', () => {
  beforeEach(() => {
    platform.name = 'darwin'
  })

  it('restores the one entry that differs only in letter case, folder by folder', async () => {
    const volume = new FakeVolume().add('/Users').add('/Users/Me').add('/Users/Me/Desktop')

    await expect(resolveOn(volume)('/users/me/desktop')).resolves.toBe('/Users/Me/Desktop')
  })

  it('keeps a name its folder holds exactly, before any that differs in case', async () => {
    const volume = new FakeVolume().add('/Users').add('/users').add('/users/me')

    await expect(resolveOn(volume)('/users/me')).resolves.toBe('/users/me')
  })

  it('follows links, relative or absolute, and goes on with the names after them', async () => {
    const volume = new FakeVolume()
      .add('/private')
      .add('/private/tmp')
      .add('/private/tmp/Work')
      .add('/private/tmp/Work/a.ts', { type: 'File' })
      .add('/tmp', { type: 'SymbolicLink', target: 'private/tmp' })
      .add('/home', { type: 'Directory', modifiedAt: SETTLED_AT })
      .add('/home/work', { type: 'SymbolicLink', target: '/tmp/work' })
    const resolve = resolveOn(volume)

    await expect(resolve('/tmp/work/a.ts')).resolves.toBe('/private/tmp/Work/a.ts')
    await expect(resolve('/home/work/../work/a.ts')).resolves.toBe('/private/tmp/Work/a.ts')
  })

  it('fails as realpath does where nothing is there, or where links go round', async () => {
    const volume = new FakeVolume()
      .add('/loop', { type: 'SymbolicLink', target: '/loop' })
      .add('/dangling', { type: 'SymbolicLink', target: '/nowhere' })
    const resolve = resolveOn(volume)

    await expect(resolve('/missing/file')).rejects.toMatchObject({ reason: { _tag: 'NotFound' } })
    await expect(resolve('/dangling')).rejects.toMatchObject({ reason: { _tag: 'NotFound' } })
    // As Effect's Node file system reports Node's ELOOP: BadResource, with the system error under it
    // (a worktree behind a looping link reads as "not a folder" from that code).
    await expect(resolve('/loop')).rejects.toMatchObject({
      reason: {
        _tag: 'BadResource',
        cause: {
          code: 'ELOOP',
          message: "ELOOP: too many symbolic links encountered, realpath '/loop'",
        },
      },
    })
  })

  it('looks each folder and name up once for calls running at the same time', async () => {
    const volume = new FakeVolume().add('/Work').add('/Work/Src')
    for (let index = 0; index < 20; index += 1) {
      volume.add(`/Work/Src/f${String(index)}.ts`, { type: 'File' })
    }
    const resolve = resolveOn(volume)

    const reals = await Promise.all(
      Array.from({ length: 20 }, (_, index) => resolve(`/work/src/f${String(index)}.ts`)),
    )

    expect(reals[7]).toBe('/Work/Src/f7.ts')
    // One lookup per folder on the way and one per file; one listing per folder.
    expect(volume.calls.lstat).toBe(2 + 20)
    expect(volume.calls.readDirectory).toBe(3)
    expect(volume.calls.stat).toBe(3)
  })

  it('answers a later call from what it kept, checking only that the folders are unchanged', async () => {
    const volume = new FakeVolume().add('/Work').add('/Work/a.ts', { type: 'File' })
    const resolve = resolveOn(volume)
    await resolve('/work/a.ts')
    const { lstat, readDirectory } = volume.calls

    await expect(resolve('/work/a.ts')).resolves.toBe('/Work/a.ts')
    expect(volume.calls.lstat).toBe(lstat)
    expect(volume.calls.readDirectory).toBe(readDirectory)
  })

  it('looks a name up again once its folder changed', async () => {
    const volume = new FakeVolume().add('/Work').add('/Work/a.ts', { type: 'File' })
    const resolve = resolveOn(volume)
    await resolve('/work/a.ts')

    volume.nodes.delete('/Work/a.ts')
    volume.add('/Work/A.ts', { type: 'File' })
    volume.add('/Work', { type: 'Directory', modifiedAt: SETTLED_AT + 1 })

    await expect(resolve('/work/a.ts')).resolves.toBe('/Work/A.ts')
  })

  it('looks names up again once who may look into their folder changed', async () => {
    const volume = new FakeVolume().add('/Work').add('/Work/a.ts', { type: 'File' })
    const resolve = resolveOn(volume)
    await resolve('/work/a.ts')
    const { lstat } = volume.calls

    volume.add('/Work', { type: 'Directory', modifiedAt: SETTLED_AT, mode: 0o700 })

    await resolve('/work/a.ts')
    expect(volume.calls.lstat).toBe(lstat + 1)
  })

  it('trusts nothing a later call reads in a folder modified just before it was read', async () => {
    const volume = new FakeVolume()
      .add('/Work', { type: 'Directory', modifiedAt: Date.now() })
      .add('/Work/a.ts', { type: 'File' })
    const resolve = resolveOn(volume)
    await resolve('/work/a.ts')
    const { lstat } = volume.calls

    await resolve('/work/a.ts')
    expect(volume.calls.lstat).toBe(lstat + 1)
  })
})

describe('realPathAsStored elsewhere', () => {
  it('keeps the case it was given on Linux, whose realpath never changed it', async () => {
    platform.name = 'linux'
    const volume = new FakeVolume().add('/Users')

    await expect(resolveOn(volume)('/users')).resolves.toBe('/users')
    expect(volume.calls.readDirectory).toBe(0)
  })

  it("answers FileSystem's realPath on Windows, which resolves natively", async () => {
    platform.name = 'win32'
    const volume = new FakeVolume()

    await expect(resolveOn(volume)('/users')).resolves.toBe('/users')
    expect(volume.calls.realPath).toBe(1)
  })
})

// macOS and Linux: Windows resolves the stored case natively, with drive-letter paths.
describe.skipIf(process.platform === 'win32')('realPathAsStored on this volume', () => {
  let root = ''

  beforeEach(async () => {
    root = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'ow-real-path-')))
    await fs.mkdir(path.join(root, 'Project', 'src'), { recursive: true })
    await fs.writeFile(path.join(root, 'Project', 'src', 'a.ts'), '')
    await fs.symlink(path.join(root, 'Project'), path.join(root, 'linked'))
    await fs.symlink('../linked/src', path.join(root, 'Project', 'relative'))
  })

  afterEach(async () => {
    await fs.rm(root, { recursive: true, force: true })
  })

  it('answers as realpathSync.native does, through links and in any spelling', async () => {
    const inputs = [
      path.join(root, 'linked', 'src', 'a.ts'),
      path.join(root, 'Project', 'relative', 'a.ts'),
      path.join(root, 'PROJECT', 'SRC', 'A.TS'),
      path.join(root, 'linked'),
    ]
    for (const input of inputs) {
      const native = (() => {
        try {
          return realpathSync.native(input)
        } catch {
          return undefined
        }
      })()
      const answer = runPlatformEffect(realPathAsStored(input))
      if (native === undefined) {
        await expect(answer).rejects.toMatchObject({ reason: { _tag: 'NotFound' } })
      } else {
        await expect(answer).resolves.toBe(native)
      }
    }
  })

  it('fails with NotFound where nothing is there', async () => {
    await expect(
      runPlatformEffect(realPathAsStored(path.join(root, 'Project', 'missing'))),
    ).rejects.toMatchObject({ reason: { _tag: 'NotFound' } })
  })
})
