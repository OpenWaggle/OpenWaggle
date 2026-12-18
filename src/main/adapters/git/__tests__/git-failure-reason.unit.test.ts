import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { installFakeChildProcesses } from '../../../test-support/platform-doubles'
import { restoreNodePlatformServices } from '../../../test-support/platform-file-system'

vi.mock('../../../desktop-shell-environment-process', () => ({
  desktopShellEnvironmentReady: () => Promise.resolve(),
}))

const { gitFailureReason, runGit } = await import('../run-git')
const { pathNotFound } = await import('../platform-files')

afterEach(() => {
  restoreNodePlatformServices()
})

/*
 * #634: Git that could not start wrote no stderr, and the error said only "Could not list turn
 * checkpoint refs". A failed result now says why, in words a log line may carry.
 */
describe('why a Git child failed', () => {
  it.each([
    [{ timedOut: true, aborted: true }, 'Git ran past its time limit and was stopped'],
    [{ aborted: true }, 'Git was stopped because its operation was cancelled'],
    [{ maxBufferExceeded: true, executionFailed: true }, 'Git printed more than its output limit'],
    [{ executionFailed: true, executionError: 'EACCES' }, 'Git could not run (EACCES)'],
    [{ executionFailed: true }, 'Git did not exit normally'],
    [{ code: 128 }, 'Git exited with code 128'],
  ])('%o reads "%s"', (fields, reason) => {
    expect(gitFailureReason({ stdout: '', stderr: '', code: 1, ...fields })).toBe(reason)
  })

  // The fake spawner fails with the platform's reason and no system code under it.
  it("keeps the platform's reason when Git could not start and no system code says why", async () => {
    installFakeChildProcesses(() => ({ notStarted: 'PermissionDenied' }))

    const result = await runGit('/repository', ['status'])

    expect(result).toMatchObject({ code: 1, executionFailed: true })
    expect(result.executionError).toBe('PermissionDenied')
    expect(gitFailureReason(result)).toBe('Git could not run (PermissionDenied)')
  })

  it('carries no execution error for Git that ran and failed', async () => {
    installFakeChildProcesses(() => ({ code: 128, stderr: 'fatal: bad' }))

    const result = await runGit('/repository', ['status'])

    expect(result.executionError).toBeUndefined()
    expect(gitFailureReason(result)).toBe('Git exited with code 128')
  })
})

describe('pathNotFound', () => {
  let root = ''

  afterEach(async () => {
    if (root) await fs.rm(root, { recursive: true, force: true })
    root = ''
  })

  it('is true only when nothing is there, and false for a folder that is', async () => {
    root = await fs.mkdtemp(path.join(os.tmpdir(), 'ow-path-not-found-'))

    await expect(pathNotFound(path.join(root, 'gone'))).resolves.toBe(true)
    await expect(pathNotFound(root)).resolves.toBe(false)
  })

  // Runs on macOS and Linux: Windows answers ENOENT, not ENOTDIR, for a path through a file.
  it.skipIf(process.platform === 'win32')(
    'rejects when it cannot tell, as for a path through a file (ENOTDIR)',
    async () => {
      root = await fs.mkdtemp(path.join(os.tmpdir(), 'ow-path-not-found-'))
      const file = path.join(root, 'file')
      await fs.writeFile(file, 'x')

      await expect(pathNotFound(path.join(file, 'child'))).rejects.toThrow('ENOTDIR')
    },
  )
})
