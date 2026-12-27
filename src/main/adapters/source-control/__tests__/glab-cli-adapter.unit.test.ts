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

const GITLAB_REPOSITORY = {
  provider: 'gitlab',
  host: 'gitlab.com',
  owner: 'o',
  repository: 'r',
} satisfies SourceControlRepositoryIdentity

function gitlabProvider(repository: SourceControlRepositoryIdentity = GITLAB_REPOSITORY) {
  return getSourceControlProvider('gitlab', repository)
}

describe('gitlab adapter defaults', () => {
  beforeEach(() => runCliMock.mockReset())

  it('checks authentication for the repository GitLab host', async () => {
    runCliMock.mockResolvedValue(
      cli({ stderr: 'gitlab.example.com\n  ✓ Logged in to gitlab.example.com as octocat' }),
    )
    const provider = gitlabProvider({ ...GITLAB_REPOSITORY, host: 'gitlab.example.com' })

    await provider?.authStatus('/repo')

    expect(runCliMock).toHaveBeenCalledWith(
      'glab',
      ['auth', 'status', '--hostname', 'gitlab.example.com'],
      '/repo',
    )
  })

  it('pins a custom-host checkout to the repository and refuses a foreign URL', async () => {
    runCliMock.mockResolvedValue(cli({ stdout: '' }))
    const provider = gitlabProvider({
      ...GITLAB_REPOSITORY,
      host: 'gitlab.example.com',
      owner: 'groups/team',
      repository: 'project',
    })

    await expect(
      provider?.checkoutChangeRequest(
        '/repo',
        'https://gitlab.example.com/groups/team/project/-/merge_requests/4',
      ),
    ).resolves.toEqual({ ok: true, reference: '4' })
    await expect(
      provider?.checkoutChangeRequest('/repo', 'https://gitlab.com/o/other/-/merge_requests/1'),
    ).resolves.toMatchObject({ ok: false, code: 'invalid-target' })

    expect(runCliMock).toHaveBeenCalledTimes(1)
    expect(runCliMock).toHaveBeenCalledWith(
      'glab',
      ['mr', 'checkout', '4', '--repo', 'https://gitlab.example.com/groups/team/project'],
      '/repo',
    )
  })
})
