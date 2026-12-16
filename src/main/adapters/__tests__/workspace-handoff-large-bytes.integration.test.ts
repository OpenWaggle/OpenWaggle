import fs from 'node:fs/promises'
import path from 'node:path'
import * as Effect from 'effect/Effect'
import type * as FileSystem from 'effect/FileSystem'
import * as Sink from 'effect/Sink'
import * as Stream from 'effect/Stream'
import { makeHandle } from 'effect/process/ChildProcessSpawner'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { systemFailure } from '../git/__tests__/file-system-doubles.test-support'
import { installAlteredPlatform } from '../../test-support/platform-doubles'
import { restoreNodePlatformServices } from '../../test-support/platform-file-system'
import {
  applyWorkspaceHandoffSeed,
  captureWorkspaceHandoffSeed,
} from '../git/workspace-handoff-snapshot'
import {
  createHandoffRepository,
  git,
  REAL_GIT_TEST_TIMEOUT_MS,
  statusOf,
} from './workspace-handoff-git.test-support'

const MIB = 1024 * 1024
/** Far more than a pipe's high-water mark (16 KiB) and Git's pipe pieces (64 KiB). */
const LARGE = 8 * MIB
/** What a file the handoff writes may hold in memory at once, waiting for the disk. */
const HELD_AT_MOST = MIB
/** How long the disk takes for each piece, so that Git is faster than it. */
const SLOW_DISK_MS = 2
/** A line as the source holds it on disk, with CRLF. */
const LINE = 'a line of text that the source holds with CRLF\r\n'

/**
 * The most bytes a scratch file of the handoff held unwritten at once, and after how many bytes
 * the disk is full (never, while null). Held is what `git cat-file` printed that main code took
 * and the disk has not yet.
 */
const scratch: { mostHeld: number; fullAfter: number | null; taken: number; written: number } = {
  mostHeld: 0,
  fullAfter: null,
  taken: 0,
  written: 0,
}

const isScratchFile = (file: string) => file.includes('openwaggle-handoff-bytes')

beforeAll(() => {
  installAlteredPlatform({
    spawn: (real) => (command) =>
      Effect.map(real.spawn(command), (handle) => {
        const isBlobRead = command._tag === 'StandardCommand' && command.args.includes('cat-file')
        if (!isBlobRead) return handle
        const stdout = Stream.tap(handle.stdout, (chunk) =>
          Effect.sync(() => {
            scratch.taken += chunk.byteLength
            scratch.mostHeld = Math.max(scratch.mostHeld, scratch.taken - scratch.written)
          }),
        )
        return makeHandle({ ...handle, stdout })
      }),
    fileSystem: (real) => ({
      sink: (file, options) =>
        isScratchFile(file) ? scratchSink(real, file, options) : real.sink(file, options),
    }),
  })
})
afterAll(restoreNodePlatformServices)

/** The pieces of `chunks` as one. */
function concatenated(chunks: readonly Uint8Array[]) {
  return chunks.length === 1 && chunks[0] !== undefined ? chunks[0] : Buffer.concat(chunks)
}

/**
 * The disk of a scratch file: each piece reaches it only after a while, or, once it holds
 * `fullAfter` bytes, every piece fails as a full disk does.
 */
function scratchSink(
  real: FileSystem.FileSystem,
  file: string,
  options: Parameters<FileSystem.FileSystem['sink']>[1],
) {
  const opened = real.open(file, { ...options, flag: options?.flag ?? 'w' })
  return Sink.unwrap(
    Effect.map(opened, (handle) =>
      Sink.forEachArray((chunks: readonly Uint8Array[]) => {
        const chunk = concatenated(chunks)
        const { fullAfter } = scratch
        if (fullAfter !== null && scratch.written + chunk.byteLength > fullAfter) {
          const message = 'ENOSPC: no space left on device, write'
          return Effect.fail(
            systemFailure({ code: 'ENOSPC', method: 'write', path: file, message }),
          )
        }
        const wait = fullAfter === null ? Effect.sleep(SLOW_DISK_MS) : Effect.void
        return wait.pipe(
          Effect.andThen(handle.writeAll(chunk)),
          Effect.tap(() =>
            Effect.sync(() => {
              scratch.written += chunk.byteLength
            }),
          ),
        )
      }),
    ),
  )
}

/*
 * Review round 3 of #610 (B-P3b). A handoff reads a file's bytes out of Git into a scratch file.
 * It wrote every piece Git gave it without waiting for the file to take the one before, so a
 * large file that is not kept with LFS was held in memory whole while the disk caught up. Git's
 * output now goes into the file as a stream, which pauses Git.
 */
describe('a Workspace handoff of a large file', () => {
  let temporaryRoot = ''
  let repository = ''
  let target = ''

  beforeEach(async () => {
    ;({ temporaryRoot, repository } = await createHandoffRepository())
    // `text=auto` stores a CRLF file with LF, so its bytes go through a scratch file.
    await fs.writeFile(path.join(repository, '.gitattributes'), '* text=auto\n')
    await git(repository, ['add', '.'])
    await git(repository, ['commit', '-m', 'text=auto'])
    target = path.join(temporaryRoot, 'existing')
    await git(repository, ['worktree', 'add', '-b', 'existing', target, 'HEAD'])
    Object.assign(scratch, { mostHeld: 0, fullAfter: null, taken: 0, written: 0 })
  })

  afterEach(async () => {
    await fs.rm(temporaryRoot, { recursive: true, force: true })
  })

  it(
    'writes its bytes without holding them in memory whole',
    async () => {
      const bytes = Buffer.from(LINE.repeat(Math.ceil(LARGE / LINE.length)))
      await fs.writeFile(path.join(repository, 'large.txt'), bytes)
      const seed = await captureWorkspaceHandoffSeed({
        projectPath: repository,
        workingPath: repository,
        workspaceId: 'large',
      })

      await applyWorkspaceHandoffSeed({ projectPath: repository, workingPath: target, ...seed })

      expect((await fs.readFile(path.join(target, 'large.txt'))).equals(bytes)).toBe(true)
      expect(scratch.mostHeld).toBeGreaterThan(0)
      expect(scratch.mostHeld).toBeLessThan(HELD_AT_MOST)
    },
    REAL_GIT_TEST_TIMEOUT_MS,
  )

  /*
   * Git is still writing a large file when the disk fills: the stream is closed on it and it ends
   * with an error and nothing to say. The person read "Git returned an error" for a full disk.
   */
  it.each([
    ['a large file, which Git is still writing when the disk fills', LARGE, MIB],
    ['a small file, which Git has written whole by then', LINE.length, 0],
  ])(
    'says the disk’s own error for %s, and leaves the target as it was',
    async (_what, size, room) => {
      const bytes = Buffer.from(LINE.repeat(Math.ceil(size / LINE.length)))
      await fs.writeFile(path.join(repository, 'large.txt'), bytes)
      const seed = await captureWorkspaceHandoffSeed({
        projectPath: repository,
        workingPath: repository,
        workspaceId: 'full',
      })
      scratch.fullAfter = room

      const refused = await applyWorkspaceHandoffSeed({
        projectPath: repository,
        workingPath: target,
        ...seed,
      }).then(
        () => 'applied',
        (error: unknown) => String(error),
      )

      expect(refused).toBe(
        "Error: Writing a file's bytes into the Git directory failed: ENOSPC: no space left on device, write",
      )
      await expect(statusOf(target)).resolves.toBe('')
      await expect(fs.access(path.join(target, 'large.txt'))).rejects.toThrow()
      const gitDir = await git(target, ['rev-parse', '--absolute-git-dir'])
      await expect(fs.access(path.join(gitDir, 'openwaggle-handoff-bytes'))).rejects.toThrow()
    },
    REAL_GIT_TEST_TIMEOUT_MS,
  )
})
