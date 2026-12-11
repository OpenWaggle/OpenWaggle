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

/** The most bytes a scratch file of the handoff held unwritten at once. */
const scratch = vi.hoisted(() => ({ mostHeld: 0 }))

vi.mock('node:fs', async (importOriginal) => {
  const real = await importOriginal<typeof import('node:fs')>()
  const createWriteStream: typeof real.createWriteStream = (file, options) => {
    const stream = real.createWriteStream(file, options)
    if (!String(file).includes('openwaggle-handoff-bytes')) return stream
    slowDown(stream)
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
    scratch.mostHeld = 0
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
})
