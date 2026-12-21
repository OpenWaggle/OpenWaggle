import { execFileSync } from 'node:child_process'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { SESSION_INPUT_LIMITS } from '@shared/session-input-limits'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import {
  linkStatus,
  openGuardedFile,
  type ProtectedFileHandle,
} from '../adapters/protected-files/protected-files'
import { parseMcpCliArguments } from '../mcp-cli-arguments'
import {
  type CliInputFiles,
  readUtf8File,
  resolveSessionsCliMessageInput,
} from '../sessions-cli-message-input'

/** Longer than one jiffy at the lowest common kernel tick rate (100 Hz). */
const COARSE_CHANGE_TIME_TICK_MS = 25

/** The protected file reads, whose opened files read through `read` instead. */
function withFileReads(
  read: (handle: ProtectedFileHandle, ...args: ReadArguments) => Promise<number>,
) {
  const files: CliInputFiles = {
    linkStatus,
    openGuardedFile: async (filePath) => {
      const handle = await openGuardedFile(filePath)
      return { ...handle, read: (...args: ReadArguments) => read(handle, ...args) }
    },
  }
  return files
}

type ReadArguments = Parameters<ProtectedFileHandle['read']>

describe('Hive CLI file input', () => {
  let root = ''

  beforeEach(async () => {
    root = await fs.mkdtemp(path.join(os.tmpdir(), 'openwaggle-cli-file-input-'))
  })

  afterEach(async () => {
    await fs.rm(root, { recursive: true, force: true })
  })

  it('rejects oversized and non-regular files before reading their contents', async () => {
    const oversizedPath = path.join(root, 'oversized.txt')
    await fs.writeFile(oversizedPath, '')
    await fs.truncate(oversizedPath, SESSION_INPUT_LIMITS.persistedTextBytes + 1)

    await expect(
      resolveSessionsCliMessageInput(
        'message',
        parseMcpCliArguments(['session-1', '--input-file', oversizedPath]),
      ),
    ).rejects.toThrow('exceeds 16 MiB')
    await expect(
      resolveSessionsCliMessageInput(
        'message',
        parseMcpCliArguments(['session-1', '--input-file', root]),
      ),
    ).rejects.toThrow('regular file')
  })

  it('refuses a symlink, even to a regular file', async () => {
    const target = path.join(root, 'target.txt')
    const link = path.join(root, 'link.txt')
    await fs.writeFile(target, 'linked')
    await fs.symlink(target, link)

    await expect(readUtf8File(link)).rejects.toThrow('regular file')
    await expect(readUtf8File(target)).resolves.toBe('linked')
  })

  // POSIX only: mkfifo makes the FIFO.
  it.runIf(process.platform !== 'win32')(
    'refuses a FIFO swapped in after the path was checked, without blocking on it',
    async () => {
      const inputPath = path.join(root, 'prompt.txt')
      await fs.writeFile(inputPath, 'regular')
      const checkedStatus = await linkStatus(inputPath)
      await fs.rm(inputPath)
      execFileSync('mkfifo', [inputPath])
      const swappedFiles: CliInputFiles = {
        linkStatus: async (filePath) =>
          filePath === inputPath ? checkedStatus : linkStatus(filePath),
        openGuardedFile,
      }

      await expect(readUtf8File(inputPath, swappedFiles)).rejects.toThrow('regular file')
    },
  )

  it('reads until EOF when the filesystem returns short regular-file reads', async () => {
    const inputPath = path.join(root, 'prompt.txt')
    const input = 'read every byte despite short reads'
    await fs.writeFile(inputPath, input)
    const shortReadFiles = withFileReads((handle, buffer, offset, length, position) =>
      handle.read(buffer, offset, Math.min(length, 3), position),
    )

    await expect(readUtf8File(inputPath, shortReadFiles)).resolves.toBe(input)
  })

  it('rejects a regular file that changes while it is being read', async () => {
    const inputPath = path.join(root, 'prompt.txt')
    await fs.writeFile(inputPath, 'initial')
    let changed = false
    const growingFiles = withFileReads(async (handle, ...args) => {
      if (!changed) {
        changed = true
        await fs.appendFile(inputPath, ' growth')
      }
      return handle.read(...args)
    })

    await expect(readUtf8File(inputPath, growingFiles)).rejects.toThrow(
      'changed while it was being read',
    )
  })

  it('rejects a regular file rewritten in place to the same size while it is being read', async () => {
    const inputPath = path.join(root, 'prompt.txt')
    await fs.writeFile(inputPath, 'initial')
    // A whole second, which the modification time stores exactly.
    const modifiedAt = 1_700_000_000
    await fs.utimes(inputPath, modifiedAt, modifiedAt)
    let changed = false
    const rewrittenFiles = withFileReads(async (handle, ...args) => {
      if (!changed) {
        changed = true
        // Linux before multigrain timestamps (6.13) takes the change time from a clock that
        // advances once a jiffy, up to 10 ms, so a rewrite in the same tick as the utimes above
        // keeps the change time: Ubuntu 22.04's runner kernel did. A rewrite a tick later does not.
        await new Promise((resolve) => setTimeout(resolve, COARSE_CHANGE_TIME_TICK_MS))
        // Same size and modification time: only the change time tells the versions apart.
        await fs.writeFile(inputPath, 'altered')
        await fs.utimes(inputPath, modifiedAt, modifiedAt)
      }
      return handle.read(...args)
    })

    await expect(readUtf8File(inputPath, rewrittenFiles)).rejects.toThrow(
      'changed while it was being read',
    )
  })
})
