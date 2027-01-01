import { beforeEach, describe, expect, it, vi } from 'vitest'
import { parseCloneUrl } from '../../services/git/repository-clone-url'

const mocks = vi.hoisted(() => ({
  runGit: vi.fn(),
  projectPaths: vi.fn(),
}))

vi.mock('../../adapters/git/run-git', () => ({ runGit: mocks.runGit }))
vi.mock('../../session-host/change-request-page-sources', () => ({
  changeRequestProjectPaths: () => mocks.projectPaths,
}))

const { findProjectByRemote, forgetProjectRemoteScans } =
  await import('../repository-clone-existing-project')

function target(url: string) {
  const parsed = parseCloneUrl(url)
  if (!parsed.ok) throw new Error(parsed.reason)
  return parsed
}

beforeEach(() => {
  forgetProjectRemoteScans()
  mocks.runGit.mockReset()
  mocks.projectPaths.mockReset().mockResolvedValue(['/work/a', '/work/b'])
  mocks.runGit.mockImplementation(async (projectPath: string) => ({
    code: 0,
    stdout:
      projectPath === '/work/b'
        ? 'origin\thttps://mona@git.example.test/acme/widgets.git (fetch)\n'
        : 'origin\thttps://git.example.test/acme/other.git (fetch)\n',
    stderr: '',
  }))
})

describe('findProjectByRemote', () => {
  it('finds the project whose remote names the repository, user name or not', async () => {
    await expect(
      findProjectByRemote(target('https://git.example.test/acme/widgets.git')),
    ).resolves.toBe('/work/b')
  })

  it('scans the projects once per URL (two remotes read per scan) while the person edits the folder name', async () => {
    const url = target('https://git.example.test/acme/widgets.git')

    await findProjectByRemote(url, 1_000)
    await findProjectByRemote(url, 2_000)
    await findProjectByRemote(url, 3_000)

    expect(mocks.runGit).toHaveBeenCalledTimes(2)
  })

  it('scans again for another URL, after the cache expires, and after a project registers', async () => {
    const widgets = target('https://git.example.test/acme/widgets.git')

    await findProjectByRemote(widgets, 1_000)
    await findProjectByRemote(target('https://git.example.test/acme/other.git'), 1_500)
    expect(mocks.runGit).toHaveBeenCalledTimes(4)

    await findProjectByRemote(widgets, 1_000 + 16_000)
    expect(mocks.runGit).toHaveBeenCalledTimes(6)

    forgetProjectRemoteScans()
    await findProjectByRemote(widgets, 1_000 + 16_100)
    expect(mocks.runGit).toHaveBeenCalledTimes(8)
  })

  it('shares the scan still running between calls for the same URL', async () => {
    const url = target('https://git.example.test/acme/widgets.git')

    const results = await Promise.all([
      findProjectByRemote(url, 1_000),
      findProjectByRemote(url, 1_001),
      findProjectByRemote(url, 1_002),
    ])

    expect(results).toEqual(['/work/b', '/work/b', '/work/b'])
    expect(mocks.runGit).toHaveBeenCalledTimes(2)
  })

  it('does not keep a scan that failed', async () => {
    const url = target('https://git.example.test/acme/widgets.git')
    mocks.projectPaths.mockRejectedValueOnce(new Error('catalogue unavailable'))

    await expect(findProjectByRemote(url, 1_000)).rejects.toThrow('catalogue unavailable')
    await expect(findProjectByRemote(url, 1_001)).resolves.toBe('/work/b')
  })
})
