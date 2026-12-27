import type { SourceControlRepositoryIdentity } from '@shared/types/git'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { CliResult } from '../cli-runner'
import { getSourceControlProvider } from '../index'

const { runCliMock } = vi.hoisted(() => ({
  runCliMock: vi.fn(),
}))

vi.mock('../cli-runner', () => ({ runCli: runCliMock }))

function cli(partial: Partial<CliResult>) {
  return { stdout: '', stderr: '', code: 0, missing: false, ...partial } satisfies CliResult
}

const GITHUB_REPOSITORY = {
  provider: 'github',
  host: 'github.com',
  owner: 'o',
  repository: 'r',
} satisfies SourceControlRepositoryIdentity

function githubProvider(repository: SourceControlRepositoryIdentity = GITHUB_REPOSITORY) {
  return getSourceControlProvider('github', repository)
}

describe('source control provider selection', () => {
  it('selects gh/glab adapters by id', () => {
    expect(githubProvider()?.id).toBe('github')
    expect(
      getSourceControlProvider('gitlab', {
        provider: 'gitlab',
        host: 'gitlab.com',
        owner: 'o',
        repository: 'r',
      })?.id,
    ).toBe('gitlab')
    expect(getSourceControlProvider(null, null)).toBeNull()
    expect(getSourceControlProvider('gitlab', GITHUB_REPOSITORY)).toBeNull()
  })
})

describe('github adapter typed failures (never throws)', () => {
  beforeEach(() => runCliMock.mockReset())

  it('returns cli-missing when gh is not installed', async () => {
    runCliMock.mockResolvedValue(cli({ missing: true, code: 1 }))
    const provider = githubProvider()
    await expect(provider?.authStatus('/repo')).resolves.toEqual({
      ok: false,
      code: 'cli-missing',
      message: 'GitHub CLI (gh) is not installed.',
    })
  })

  it('checks authentication for the repository host instead of another configured host', async () => {
    runCliMock.mockResolvedValue(
      cli({ stderr: 'github.example.com\n  ✓ Logged in to github.example.com account octocat' }),
    )
    const provider = githubProvider({
      ...GITHUB_REPOSITORY,
      host: 'github.example.com',
    })

    await provider?.authStatus('/repo')

    expect(runCliMock).toHaveBeenCalledWith(
      'gh',
      ['auth', 'status', '--active', '--hostname', 'github.example.com'],
      '/repo',
    )
  })

  it('returns not-authenticated when a PR command fails with auth error', async () => {
    runCliMock.mockResolvedValue(cli({ code: 1, stderr: 'authentication required' }))
    const provider = githubProvider()
    await expect(provider?.checkoutChangeRequest('/repo', '7')).resolves.toMatchObject({
      ok: false,
      code: 'not-authenticated',
    })
  })

  it('maps a not-found PR to a friendly no-change-request failure', async () => {
    runCliMock.mockResolvedValue(cli({ code: 1, stderr: 'no pull requests found for branch feat' }))
    const provider = githubProvider()
    await expect(provider?.checkoutChangeRequest('/repo', '7')).resolves.toMatchObject({
      ok: false,
      code: 'no-change-request',
    })
  })

  it('checks a change request out by reference', async () => {
    runCliMock.mockResolvedValue(cli({ stdout: '' }))
    const provider = githubProvider()
    await expect(provider?.checkoutChangeRequest('/repo', '42')).resolves.toEqual({
      ok: true,
      reference: '42',
    })
    expect(runCliMock).toHaveBeenCalledWith(
      'gh',
      ['pr', 'checkout', '42', '--repo', 'github.com/o/r'],
      '/repo',
    )
  })

  it('maps a failed checkout to a typed failure', async () => {
    runCliMock.mockResolvedValue(cli({ code: 1, stderr: 'could not find pull request' }))
    const provider = githubProvider()
    await expect(provider?.checkoutChangeRequest('/repo', '999')).resolves.toMatchObject({
      ok: false,
    })
  })

  it('collapses a same-repository URL before checkout and rejects a foreign URL', async () => {
    runCliMock.mockResolvedValue(cli({ stdout: '' }))
    const provider = githubProvider()

    await expect(
      provider?.checkoutChangeRequest('/repo', 'https://github.com/o/r/pull/42?diff=split'),
    ).resolves.toEqual({ ok: true, reference: '42' })
    await expect(
      provider?.checkoutChangeRequest('/repo', 'https://github.com/o/other/pull/42'),
    ).resolves.toMatchObject({ ok: false, code: 'invalid-target' })

    expect(runCliMock).toHaveBeenCalledTimes(1)
    expect(runCliMock).toHaveBeenCalledWith(
      'gh',
      ['pr', 'checkout', '42', '--repo', 'github.com/o/r'],
      '/repo',
    )
  })
})
