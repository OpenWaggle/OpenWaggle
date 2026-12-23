import fs from 'node:fs/promises'
import { describe, expect, it, vi } from 'vitest'
import type * as RunGit from '../run-git'
import { temporaryTestDirectory } from '../../../test-support/temporary-test-directory'

const git = vi.hoisted(() => ({ runGit: vi.fn() }))
vi.mock('../run-git', async (importOriginal) => ({
  ...(await importOriginal<typeof RunGit>()),
  runGit: git.runGit,
}))

const { readRepositoryIdentity } = await import('../repository-identity')

const NOT_RUN = { stdout: '', stderr: '', code: 1, executionFailed: true, executionError: 'ENOENT' }
const TIMED_OUT = { stdout: '', stderr: '', code: 1, timedOut: true }
const FAILED = { stdout: '', stderr: 'fatal: bad config line 1', code: 128 }

/** A Git that says this folder is its own common directory, then answers `listing`. */
async function gitAnswering(listing: object) {
  const folder = await fs.realpath(await temporaryTestDirectory('openwaggle-identity-read-'))
  git.runGit.mockReset()
  git.runGit
    .mockResolvedValueOnce({ stdout: `${folder}\n`, stderr: '', code: 0 })
    .mockResolvedValueOnce(listing)
  return folder
}

// A Git that did not answer says nothing about the folder, so the read must not guess.
describe('readRepositoryIdentity when Git does not answer', () => {
  it.each([
    { failure: 'Git cannot start', result: NOT_RUN, reason: /Git could not run \(ENOENT\)/u },
    { failure: 'Git runs past its time limit', result: TIMED_OUT, reason: /time limit/u },
  ])('rejects when $failure on the repository read', async ({ result, reason }) => {
    const folder = await fs.realpath(await temporaryTestDirectory('openwaggle-identity-read-'))
    git.runGit.mockReset()
    git.runGit.mockResolvedValueOnce(result)

    await expect(readRepositoryIdentity(folder)).rejects.toThrow(reason)
  })

  it.each([
    { failure: 'Git cannot start', result: NOT_RUN, reason: /Git could not run \(ENOENT\)/u },
    { failure: 'Git runs past its time limit', result: TIMED_OUT, reason: /time limit/u },
    {
      failure: 'Git fails',
      result: FAILED,
      reason: /could not list the remotes: Git exited with code 128/u,
    },
  ])('rejects when $failure on the remote listing', async ({ result, reason }) => {
    const folder = await gitAnswering(result)

    await expect(readRepositoryIdentity(folder)).rejects.toThrow(reason)
  })
})
