import fs from 'node:fs/promises'
import path from 'node:path'
import type { Writable } from 'node:stream'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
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
/** Far more than a write stream's high-water mark (16 KiB) and Git's pipe pieces (64 KiB). */
const LARGE = 8 * MIB
/** What a file the handoff writes may hold in memory at once, waiting for the disk. */
const HELD_AT_MOST = MIB
/** How long the disk takes for each piece, so that Git is faster than it. */
const SLOW_DISK_MS = 2
/** A line as the source holds it on disk, with CRLF. */
const LINE = 'a line of text that the source holds with CRLF\r\n'

/**
 * The most bytes a scratch file of the handoff held unwritten at once, and after how many bytes
 * the disk is full (never, while null).
 */
const scratch = vi.hoisted(() => {
  const state: { mostHeld: number; fullAfter: number | null; written: number } = {
    mostHeld: 0,
    fullAfter: null,
    written: 0,
  }
  return state
})

vi.mock('node:fs', async (importOriginal) => {
  const real = await importOriginal<typeof import('node:fs')>()
  const createWriteStream: typeof real.createWriteStream = (file, options) => {
    const stream = real.createWriteStream(file, options)
    if (!String(file).includes('openwaggle-handoff-bytes')) return stream
    if (scratch.fullAfter === null) slowDown(stream)
    else fillUp(stream, scratch.fullAfter)
    return stream
  }
  return { ...real, default: { ...real, createWriteStream }, createWriteStream }
})

/** Each piece reaches the disk only after a while; what waits for it is counted. */
function slowDown(stream: Writable) {
  const write = stream._write.bind(stream)
  stream._write = (chunk, encoding, callback) => {
    scratch.mostHeld = Math.max(scratch.mostHeld, stream.writableLength)
    setTimeout(() => write(chunk, encoding, callback), SLOW_DISK_MS)
  }
  // Pieces that waited together reach the disk together, through `_writev`.
  const writev = stream._writev?.bind(stream)
  if (writev) {
    stream._writev = (chunks, callback) => {
      scratch.mostHeld = Math.max(scratch.mostHeld, stream.writableLength)
      setTimeout(() => writev(chunks, callback), SLOW_DISK_MS)
    }
  }
}

/** The disk takes `room` bytes and then fails every piece as a full disk does. */
function fillUp(stream: Writable, room: number) {
  const isFullAfter = (bytes: number) => {
    scratch.written += bytes
    return scratch.written > room
  }
  const full = () =>
    Object.assign(new Error('ENOSPC: no space left on device, write'), { code: 'ENOSPC' })
  const write = stream._write.bind(stream)
  stream._write = (chunk, encoding, callback) => {
    if (isFullAfter(Buffer.byteLength(chunk))) callback(full())
    else write(chunk, encoding, callback)
  }
  const writev = stream._writev?.bind(stream)
  if (writev) {
    stream._writev = (chunks, callback) => {
      const bytes = chunks.reduce((sum, piece) => sum + Buffer.byteLength(piece.chunk), 0)
      if (isFullAfter(bytes)) callback(full())
      else writev(chunks, callback)
    }
  }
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
    Object.assign(scratch, { mostHeld: 0, fullAfter: null, written: 0 })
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
