import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import * as Effect from 'effect/Effect'
import * as FileSystem from 'effect/FileSystem'
import { isPlatformError } from 'effect/PlatformError'
import * as ChildProcess from 'effect/process/ChildProcess'
import * as Stream from 'effect/Stream'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { realPathOf, removeEmptyFolder } from '../../adapters/git/platform-files'
import { type PlatformServices, runPlatformEffect } from '../platform-services'

let root = ''

beforeEach(async () => {
  root = await fs.mkdtemp(path.join(os.tmpdir(), 'ow-system-words-'))
})

afterEach(async () => {
  await fs.rm(root, { recursive: true, force: true })
})

/** What Node's own file system rejects with for `operation`. */
async function nodeFailure(operation: () => Promise<unknown>) {
  try {
    await operation()
  } catch (error) {
    return error
  }
  throw new Error('The Node operation did not fail.')
}

/** The failure of a platform effect run on the installed services. */
async function platformFailure(effect: Effect.Effect<unknown, unknown, PlatformServices>) {
  try {
    await runPlatformEffect(effect)
  } catch (error) {
    return error
  }
  throw new Error('The platform effect did not fail.')
}

describe('the installed file system', () => {
  it("fails an operation with Node's message and code, keeping the reason's tag", async () => {
    const missing = path.join(root, 'missing.txt')
    const node = await nodeFailure(() => fs.readFile(missing))

    const failure = await platformFailure(FileSystem.FileSystem.use((fs) => fs.readFile(missing)))

    expect(isPlatformError(failure)).toBe(true)
    expect(failure).toMatchObject({ message: Reflect.get(Object(node), 'message'), code: 'ENOENT' })
    expect(failure).toMatchObject({ reason: { _tag: 'NotFound' } })
    expect(String(failure)).toBe(String(node))
  })

  it("words Effect code's failures the same, before they reach a Promise", async () => {
    const missing = path.join(root, 'missing')
    const message = await runPlatformEffect(
      FileSystem.FileSystem.use((fs) => fs.readDirectory(missing)).pipe(
        Effect.match({ onFailure: (error) => error.message, onSuccess: () => 'read' }),
      ),
    )

    expect(message).toMatch(/^ENOENT: no such file or directory, scandir /)
  })

  it('words the failures of an open file', async () => {
    const folder = path.join(root, 'folder')
    await fs.mkdir(folder)

    const failure = await platformFailure(
      Effect.scoped(
        FileSystem.FileSystem.use((fs) =>
          Effect.flatMap(fs.open(folder, { flag: 'r' }), (file) => file.readAlloc(16)),
        ),
      ),
    )

    expect(failure).toMatchObject({ code: 'EISDIR', message: expect.stringMatching(/^EISDIR: /) })
  })

  it('words the failures of a stream and a sink', async () => {
    const missing = path.join(root, 'missing.txt')
    const beyond = path.join(root, 'absent', 'file.txt')

    const streamed = await platformFailure(
      FileSystem.FileSystem.use((fs) => Stream.runDrain(fs.stream(missing))),
    )
    const sunk = await platformFailure(
      FileSystem.FileSystem.use((fs) =>
        Stream.run(Stream.make(new Uint8Array([1])), fs.sink(beyond)),
      ),
    )

    expect(streamed).toMatchObject({ code: 'ENOENT', message: expect.stringMatching(/^ENOENT: /) })
    expect(sunk).toMatchObject({ code: 'ENOENT', message: expect.stringMatching(/^ENOENT: /) })
  })
})

describe('the installed spawner', () => {
  it("fails a spawn in a missing working folder with Node's words", async () => {
    const missing = path.join(root, 'missing')

    const failure = await platformFailure(
      Effect.scoped(
        Effect.flatMap(ChildProcess.make('ls', [], { cwd: missing }), (child) => child.exitCode),
      ),
    )

    expect(failure).toMatchObject({
      code: 'ENOENT',
      message: `ENOENT: no such file or directory, access '${missing}'`,
    })
  })
})

describe('failures main code makes itself', () => {
  it("are worded as Node's own", async () => {
    const file = path.join(root, 'file.txt')
    await fs.writeFile(file, 'x')

    const empty = await realPathOf('').then(
      () => undefined,
      (error: unknown) => error,
    )
    const notAFolder = await platformFailure(
      FileSystem.FileSystem.use((fs) => removeEmptyFolder(fs, file)),
    )

    expect(empty).toMatchObject({
      code: 'ENOENT',
      message: "ENOENT: no such file or directory, realpath ''",
      reason: { _tag: 'NotFound' },
    })
    expect(notAFolder).toMatchObject({
      code: 'ENOTDIR',
      message: `ENOTDIR: not a directory, rmdir '${file}'`,
      reason: { _tag: 'BadResource' },
    })
  })
})
