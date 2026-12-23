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

/** A Git that says this folder is its own common directory, then answers `origin` read. */
async function gitAnswering(origin: object) {
  const folder = await fs.realpath(await temporaryTestDirectory('openwaggle-identity-read-'))
  git.runGit.mockReset()
  git.runGit
    .mockResolvedValueOnce({ stdout: `${folder}\n`, stderr: '', code: 0 })
    .mockResolvedValueOnce(origin)
  return folder
}

// The C locale keeps Git's messages English, so the "No such remote" match reads under a
// translated Git; `--git-dir` reads origin as the main checkout sees it.
describe('readRepositoryIdentity asking Git', () => {
  it('runs both reads in the C locale, the origin read through the common directory', async () => {
    const folder = await gitAnswering({
      stdout: 'https://github.com/team/app\n',
      stderr: '',
      code: 0,
    })
    const options = { timeoutMs: 10_000, env: { LC_ALL: 'C' } }

    await expect(readRepositoryIdentity(folder)).resolves.toEqual({
      kind: 'remote',
      remote: 'github.com/team/app',
    })
    expect(git.runGit.mock.calls).toEqual([
      [folder, ['rev-parse', '--path-format=absolute', '--git-common-dir'], options],
      [folder, ['--git-dir', folder, 'remote', 'get-url', 'origin'], options],
    ])
  })
})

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
      reason: /could not read the origin remote: Git exited with code 128/u,
    },
  ])('rejects when $failure on the origin read', async ({ result, reason }) => {
    const folder = await gitAnswering(result)

    await expect(readRepositoryIdentity(folder)).rejects.toThrow(reason)
  })
})

describe('readRepositoryIdentity reading origin', () => {
  it('knows a repository with no origin by its common directory', async () => {
    const stderr = "error: No such remote 'origin'\n"
    const folder = await gitAnswering({ stdout: '', stderr, code: 2 })

    await expect(readRepositoryIdentity(folder)).resolves.toEqual({
      kind: 'local',
      commonDirectory: folder,
    })
  })

  it('rejects any other failure that exits 2', async () => {
    const folder = await gitAnswering({ stdout: '', stderr: 'usage: git remote', code: 2 })

    await expect(readRepositoryIdentity(folder)).rejects.toThrow(/exited with code 2/u)
  })

  it.each([
    {
      url: 'https://github.com/team/app\n',
      identity: { kind: 'remote', remote: 'github.com/team/app' },
    },
    { url: 'https://github.com/team/app\r\n', identity: null },
    { url: 'https://github.com/team/app\n\n', identity: null },
  ])('takes only the final newline off $url', async ({ url, identity }) => {
    const folder = await gitAnswering({ stdout: url, stderr: '', code: 0 })

    await expect(readRepositoryIdentity(folder)).resolves.toEqual(
      identity ?? { kind: 'local', commonDirectory: folder },
    )
  })
})
