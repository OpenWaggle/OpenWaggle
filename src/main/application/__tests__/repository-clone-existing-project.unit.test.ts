import { beforeEach, describe, expect, it, vi } from 'vitest'
import { parseCloneUrl } from '../../services/git/repository-clone-url'

const mocks = vi.hoisted(() => ({
  listGitRemotes: vi.fn(),
  projectPaths: vi.fn(),
}))

vi.mock('../../services/git/primary-remote', () => ({ listGitRemotes: mocks.listGitRemotes }))
vi.mock('../../session-host/change-request-page-sources', () => ({
  changeRequestProjectPaths: () => mocks.projectPaths,
}))

const { findProjectByRemote, forgetProjectRemotes, keptProjectRemotes, MAX_PROJECTS_READ } =
  await import('../repository-clone-existing-project')

function target(url: string) {
  const parsed = parseCloneUrl(url)
  if (!parsed.ok) throw new Error(parsed.reason)
  return parsed
}

function remotesOf(urls: Record<string, string>) {
  mocks.listGitRemotes.mockImplementation(async (projectPath: string) => {
    const url = urls[projectPath]
    return url === undefined ? [] : [{ name: 'origin', url }]
  })
}

beforeEach(() => {
  forgetProjectRemotes()
  mocks.listGitRemotes.mockReset()
  mocks.projectPaths.mockReset().mockResolvedValue(['/work/a', '/work/b'])
  remotesOf({
    '/work/a': 'https://git.example.test/acme/other.git',
    '/work/b': 'https://mona@git.example.test/acme/widgets.git',
  })
})

describe('findProjectByRemote', () => {
  it.each([
    'https://git.example.test/acme/widgets',
    'https://git.example.test/acme/widgets.git',
    'https://GIT.example.test/Acme/Widgets.git',
    'ssh://git@git.example.test/acme/widgets.git',
    'git@git.example.test:acme/widgets.git',
  ])('finds the project whose remote names the repository as %s', async (url) => {
    await expect(findProjectByRemote(target(url))).resolves.toBe('/work/b')
  })

  it.each([
    'git@git.example.test:acme/widgets.git',
    'ssh://git@git.example.test/acme/widgets.git',
    'git://git.example.test/acme/widgets',
    'http://git.example.test/acme/widgets.git',
    'https://mona@git.example.test/acme/widgets.git',
  ])('matches a project whose remote is %s, whichever way the URL is pasted', async (remote) => {
    remotesOf({ '/work/a': remote })

    await expect(
      findProjectByRemote(target('https://git.example.test/acme/widgets.git')),
    ).resolves.toBe('/work/a')
  })

  it('matches any remote of a project, not only origin', async () => {
    mocks.listGitRemotes.mockImplementation(async (projectPath: string) =>
      projectPath === '/work/a'
        ? [
            { name: 'origin', url: 'https://git.example.test/mona/fork.git' },
            { name: 'upstream', url: 'https://git.example.test/acme/widgets.git' },
          ]
        : [],
    )

    await expect(
      findProjectByRemote(target('https://git.example.test/acme/widgets.git')),
    ).resolves.toBe('/work/a')
  })

  it('keeps only the host, owner and repository of a remote, never the URL Git printed', async () => {
    remotesOf({
      '/work/a': 'https://x-access-token:ghp_secret@git.example.test/acme/widgets.git',
      '/work/b': 'git@git.example.test:acme/other.git',
    })

    await findProjectByRemote(target('https://git.example.test/acme/widgets.git'))

    const kept = await keptProjectRemotes()
    expect(kept).toEqual([
      {
        projectPath: '/work/a',
        identities: [{ host: 'git.example.test', owner: 'acme', repository: 'widgets' }],
      },
      {
        projectPath: '/work/b',
        identities: [{ host: 'git.example.test', owner: 'acme', repository: 'other' }],
      },
    ])
    expect(JSON.stringify(kept)).not.toContain('ghp_secret')
  })

  it('answers null when no project has a remote naming the repository', async () => {
    await expect(
      findProjectByRemote(target('https://git.example.test/acme/nothing.git')),
    ).resolves.toBeNull()
  })

  it('reads each project once for every URL and inspection, and none on a warm call', async () => {
    const widgets = target('https://git.example.test/acme/widgets.git')

    await findProjectByRemote(widgets, 1_000)
    expect(mocks.listGitRemotes).toHaveBeenCalledTimes(2)

    await findProjectByRemote(widgets, 2_000)
    await findProjectByRemote(target('https://git.example.test/acme/other.git'), 3_000)
    await findProjectByRemote(target('ssh://git@other.example.test/x/y.git'), 4_000)

    expect(mocks.listGitRemotes).toHaveBeenCalledTimes(2)
  })

  it('reads again after five minutes, after a project registers, and for a project that joins', async () => {
    const widgets = target('https://git.example.test/acme/widgets.git')

    await findProjectByRemote(widgets, 1_000)
    await findProjectByRemote(widgets, 1_000 + 5 * 60_000)
    expect(mocks.listGitRemotes).toHaveBeenCalledTimes(4)

    forgetProjectRemotes()
    await findProjectByRemote(widgets, 1_000 + 5 * 60_000 + 1)
    expect(mocks.listGitRemotes).toHaveBeenCalledTimes(6)

    mocks.projectPaths.mockResolvedValue(['/work/a', '/work/b', '/work/c'])
    await findProjectByRemote(widgets, 1_000 + 5 * 60_000 + 2)
    expect(mocks.listGitRemotes).toHaveBeenCalledTimes(7)
    expect(mocks.listGitRemotes).toHaveBeenLastCalledWith('/work/c')
  })

  it('forgets a project that leaves the catalogue and reads it again if it returns', async () => {
    const widgets = target('https://git.example.test/acme/widgets.git')
    await findProjectByRemote(widgets, 1_000)

    mocks.projectPaths.mockResolvedValue(['/work/a'])
    await findProjectByRemote(widgets, 1_001)
    mocks.projectPaths.mockResolvedValue(['/work/a', '/work/b'])
    await findProjectByRemote(widgets, 1_002)

    expect(mocks.listGitRemotes).toHaveBeenCalledTimes(3)
    expect(mocks.listGitRemotes).toHaveBeenLastCalledWith('/work/b')
  })

  it('shares a read still running between calls', async () => {
    const url = target('https://git.example.test/acme/widgets.git')

    const results = await Promise.all([
      findProjectByRemote(url, 1_000),
      findProjectByRemote(url, 1_001),
      findProjectByRemote(url, 1_002),
    ])

    expect(results).toEqual(['/work/b', '/work/b', '/work/b'])
    expect(mocks.listGitRemotes).toHaveBeenCalledTimes(2)
  })

  it('reads no more than MAX_PROJECTS_READ projects, in the Sidebar order, four at a time', async () => {
    const paths = Array.from({ length: MAX_PROJECTS_READ + 30 }, (_, index) => `/work/p${index}`)
    mocks.projectPaths.mockResolvedValue(paths)
    let running = 0
    let peak = 0
    mocks.listGitRemotes.mockImplementation(async (projectPath: string) => {
      running += 1
      peak = Math.max(peak, running)
      await new Promise((resolve) => setTimeout(resolve, 0))
      running -= 1
      return projectPath === `/work/p${MAX_PROJECTS_READ + 5}`
        ? [{ name: 'origin', url: 'https://git.example.test/acme/widgets.git' }]
        : []
    })

    await expect(
      findProjectByRemote(target('https://git.example.test/acme/widgets.git')),
    ).resolves.toBeNull()

    expect(mocks.listGitRemotes).toHaveBeenCalledTimes(MAX_PROJECTS_READ)
    expect(peak).toBeLessThanOrEqual(4)
  })

  it('keeps an empty read only 15 s, so an unmounted drive or a remote added later is seen soon', async () => {
    const url = target('https://git.example.test/acme/widgets.git')
    remotesOf({})

    await expect(findProjectByRemote(url, 1_000)).resolves.toBeNull()
    await findProjectByRemote(url, 1_000 + 14_999)
    expect(mocks.listGitRemotes).toHaveBeenCalledTimes(2)

    remotesOf({ '/work/a': 'https://git.example.test/acme/widgets.git' })
    await expect(findProjectByRemote(url, 1_000 + 15_000)).resolves.toBe('/work/a')
    expect(mocks.listGitRemotes).toHaveBeenCalledTimes(4)
  })

  it('keeps a non-empty read for the full five minutes', async () => {
    const url = target('https://git.example.test/acme/widgets.git')

    await findProjectByRemote(url, 1_000)
    await findProjectByRemote(url, 1_000 + 5 * 60_000 - 1)

    expect(mocks.listGitRemotes).toHaveBeenCalledTimes(2)
  })

  it('counts a project whose remotes cannot be read as having none, and reads it again later', async () => {
    const url = target('https://git.example.test/acme/widgets.git')
    mocks.listGitRemotes.mockRejectedValueOnce(new Error('not a repository'))

    await expect(findProjectByRemote(url, 1_000)).resolves.toBe('/work/b')
    await findProjectByRemote(url, 1_001)

    expect(mocks.listGitRemotes).toHaveBeenCalledTimes(3)
  })

  it('does not keep an answer when the catalogue cannot list the projects', async () => {
    const url = target('https://git.example.test/acme/widgets.git')
    mocks.projectPaths.mockRejectedValueOnce(new Error('catalogue unavailable'))

    await expect(findProjectByRemote(url, 1_000)).rejects.toThrow('catalogue unavailable')
    await expect(findProjectByRemote(url, 1_001)).resolves.toBe('/work/b')
  })
})
