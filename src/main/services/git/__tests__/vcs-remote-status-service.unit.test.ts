import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { ChangeRequestDriver } from '../../../ports/change-request-driver'
import { configureChangeRequestDrivers } from '../../source-control/change-request-service-runtime'
import {
  detail,
  fakeDriver,
  ok,
} from '../../source-control/__tests__/change-request-service-fixtures'

const { runGitMock, runWithGitNetworkLockMock } = vi.hoisted(() => ({
  runGitMock: vi.fn(),
  runWithGitNetworkLockMock: vi.fn(),
}))

/** The branch lookup of the GitHub driver behind the change-request service (ADR 0098). */
const findForBranchMock = vi.fn<NonNullable<ChangeRequestDriver['findForBranch']>>()

vi.mock('../../../adapters/source-control', () => ({
  getSourceControlProvider: (id?: string) =>
    id
      ? {
          id,
          account: () => null,
        }
      : undefined,
}))

vi.mock('../../../adapters/git/run-git', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../../adapters/git/run-git')>()),
  runGit: runGitMock,
}))

vi.mock('../shared', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../shared')>()),
  runGit: runGitMock,
}))

vi.mock('../../../services/git/mutation-lock', () => ({
  runWithGitNetworkLock: runWithGitNetworkLockMock,
}))

const { getRemoteVcsStatus } = await import('../vcs-status-service')

function gitResult(code: number, stdout = '', stderr = '') {
  return { code, stdout, stderr }
}

function routeGit(routes: Readonly<Record<string, ReturnType<typeof gitResult>>>) {
  runGitMock.mockImplementation(async (_path: string, args: readonly string[]) => {
    const command = args.join(' ')
    for (const [prefix, result] of Object.entries(routes)) {
      if (command.startsWith(prefix)) return result
    }
    if (command === 'rev-parse --is-inside-work-tree') return gitResult(0, 'true\n')
    return gitResult(1, '', 'unrouted')
  })
}

describe('remote VCS status', () => {
  beforeEach(() => {
    runGitMock.mockReset()
    findForBranchMock.mockReset().mockResolvedValue({
      ok: false,
      code: 'no-change-request',
      message: 'none',
    })
    configureChangeRequestDrivers(
      [
        fakeDriver(
          {
            findForBranch: findForBranchMock,
            forkParent: async () => ok({ found: false }),
            findForForkHead: async () => ({
              ok: false,
              code: 'no-change-request',
              message: 'No pull request found for ref.',
            }),
          },
          { branchLookup: true, forkLookups: true },
        ),
      ],
      { ttlMs: 0 },
    )
    runWithGitNetworkLockMock
      .mockReset()
      .mockImplementation(async (_path, operation) => operation())
  })

  afterEach(() => configureChangeRequestDrivers(null))

  it('fails with not-a-repo outside a repository', async () => {
    routeGit({ 'rev-parse --is-inside-work-tree': gitResult(128) })
    await expect(getRemoteVcsStatus('/repo')).resolves.toMatchObject({
      ok: false,
      code: 'not-a-repo',
    })
  })

  it('maps a failed fetch to remote-unreachable', async () => {
    routeGit({ fetch: gitResult(128, '', 'fatal: unable to access') })
    await expect(getRemoteVcsStatus('/repo')).resolves.toMatchObject({
      ok: false,
      code: 'remote-unreachable',
    })
    expect(runWithGitNetworkLockMock).toHaveBeenCalledWith('/repo', expect.any(Function))
  })

  it('reports ahead/behind and a null change request when no provider is detected', async () => {
    routeGit({
      fetch: gitResult(0),
      'rev-parse --abbrev-ref @{upstream}': gitResult(0, 'origin/main\n'),
      'rev-list --left-right --count': gitResult(0, '1\t2\n'),
      'symbolic-ref --quiet --short HEAD': gitResult(0, 'main\n'),
      'symbolic-ref --quiet --short refs/remotes/origin/HEAD': gitResult(0, 'origin/main\n'),
    })
    const result = await getRemoteVcsStatus('/repo')
    expect(result).toMatchObject({
      ok: true,
      status: { hasUpstream: true, aheadCount: 1, behindCount: 2, changeRequest: null },
    })
  })

  it('surfaces the open change request resolved by the provider for the current ref', async () => {
    routeGit({
      fetch: gitResult(0),
      'rev-parse --abbrev-ref @{upstream}': gitResult(0, 'origin/feature\n'),
      'rev-list --left-right --count': gitResult(0, '1\t0\n'),
      'symbolic-ref --quiet --short HEAD': gitResult(0, 'feature\n'),
      'symbolic-ref --quiet --short refs/remotes/origin/HEAD': gitResult(0, 'origin/main\n'),
      'remote get-url origin': gitResult(0, 'https://github.com/o/r.git\n'),
    })
    findForBranchMock.mockResolvedValue(
      ok(
        detail({
          title: 'Add feature',
          url: 'https://github.com/o/r/pull/7',
          headRef: 'feature',
          repository: { provider: 'github', host: 'github.com', owner: 'o', repository: 'r' },
        }),
      ),
    )

    const result = await getRemoteVcsStatus('/repo')
    expect(findForBranchMock).toHaveBeenCalledWith(
      {
        repository: { provider: 'github', host: 'github.com', owner: 'o', repository: 'r' },
        workingPath: '/repo',
      },
      'feature',
    )
    expect(result).toMatchObject({
      ok: true,
      status: { changeRequest: { url: 'https://github.com/o/r/pull/7', state: 'open' } },
    })
  })

  it('maps a provider failure to a null change request', async () => {
    routeGit({
      fetch: gitResult(0),
      'rev-parse --abbrev-ref @{upstream}': gitResult(0, 'origin/feature\n'),
      'rev-list --left-right --count': gitResult(0, '0\t0\n'),
      'symbolic-ref --quiet --short HEAD': gitResult(0, 'feature\n'),
      'symbolic-ref --quiet --short refs/remotes/origin/HEAD': gitResult(0, 'origin/main\n'),
      'remote get-url origin': gitResult(0, 'https://github.com/o/r.git\n'),
    })

    const result = await getRemoteVcsStatus('/repo')
    expect(result).toMatchObject({ ok: true, status: { changeRequest: null } })
  })
})
