import { execFile } from 'node:child_process'
import { writeFile } from 'node:fs/promises'
import path from 'node:path'
import { promisify } from 'node:util'
import type { SourceControlRepositoryIdentity } from '@shared/types/change-request'
import { describe, expect, it } from 'vitest'
import { fetchChangeRequestRef } from '../../git/change-request-ref-fetch'
import { listGitRemotes } from '../../git/primary-remote'
import { temporaryTestDirectory } from '../../../test-support/temporary-test-directory'
import { matchProjectRepository } from '../change-request-page-backend'
import { resolveSourceControlRepositoryForUrl } from '../change-request-provider'
import { createLiveSourceControlResolutionDeps } from '../live-resolution-deps'
import { resolveSourceControlRemotes } from '../source-control-remote-resolution'
import { resolutionPreferences } from '../source-control-settings-access'
import { memoryAccess } from './source-control-settings-memory'

/*
 * Real-Git multi-remote resolution and matching (#702): a project is found by any of its remotes'
 * fetch URLs (with Git `insteadOf` applied), `origin` stays first, and adoption fetches through
 * the matched non-origin remote.
 */

const execFileAsync = promisify(execFile)

async function git(cwd: string, args: readonly string[]) {
  const { stdout } = await execFileAsync('git', [...args], { cwd })
  return stdout.trim()
}

async function initRepo(root: string, name: string) {
  const dir = path.join(root, name)
  await git(root, ['init', '--quiet', '--initial-branch=main', dir])
  await git(dir, ['config', 'user.name', 'OpenWaggle Test'])
  await git(dir, ['config', 'user.email', 'openwaggle@example.test'])
  await writeFile(path.join(dir, 'README.md'), 'seed\n')
  await git(dir, ['add', '--all'])
  await git(dir, ['commit', '--quiet', '-m', 'seed'])
  return dir
}

const GITHUB_WIDGETS: SourceControlRepositoryIdentity = {
  provider: 'github',
  host: 'github.com',
  owner: 'acme',
  repository: 'widgets',
}

const SOURCE_WIDGETS: SourceControlRepositoryIdentity = {
  provider: 'tanstack-source',
  host: 'source.tanstack.com',
  owner: 'acme',
  repository: 'widgets',
}

describe('multi-remote project matching against real Git', () => {
  // Regression guard (#702): a checkout whose origin is TanStack Source and whose second remote
  // (`github`) points at GitHub resolves both remotes and returns matched remote name `'github'`.
  it('resolves a non-origin github remote alongside a TanStack Source origin', async () => {
    const root = await temporaryTestDirectory('ow-multi-remote-')
    const project = await initRepo(root, 'widgets')
    await git(project, ['remote', 'add', 'github', 'git@github.com:acme/widgets.git'])
    await git(project, ['remote', 'add', 'origin', 'https://source.tanstack.com/@acme/widgets.git'])

    const raw = await listGitRemotes(project)
    // `origin` is always ordered first regardless of when it was added.
    expect(raw.map((entry) => entry.name)).toEqual(['origin', 'github'])

    const { access } = memoryAccess()
    const deps = createLiveSourceControlResolutionDeps(resolutionPreferences(access))
    const resolved = await resolveSourceControlRemotes(
      { workingPath: project, projectPath: project },
      deps,
    )
    const entries = resolved.map((entry) => ({
      projectPath: project,
      repository: entry.repository,
      remoteName: entry.remote.name,
    }))

    expect(matchProjectRepository(entries, SOURCE_WIDGETS)).toEqual({
      projectPath: project,
      remoteName: 'origin',
      isOrigin: true,
    })
    expect(matchProjectRepository(entries, GITHUB_WIDGETS)).toEqual({
      projectPath: project,
      remoteName: 'github',
      isOrigin: false,
    })

    const forUrl = await resolveSourceControlRepositoryForUrl(
      project,
      'https://github.com/acme/widgets/pull/42',
      access,
    )
    expect(forUrl).toMatchObject({
      remoteName: 'github',
      repository: GITHUB_WIDGETS,
      info: { id: 'github', host: 'github.com' },
    })
  })

  // Regression guard (#702): Git `insteadOf` rewrites on non-origin remotes apply just like origin.
  it('applies Git insteadOf URL rewrites on non-origin remotes', async () => {
    const root = await temporaryTestDirectory('ow-multi-remote-insteadof-')
    const project = await initRepo(root, 'widgets')
    await git(project, ['remote', 'add', 'origin', 'https://source.tanstack.com/@acme/widgets.git'])
    await git(project, ['remote', 'add', 'github', 'gh-acme:widgets.git'])
    await git(project, ['config', 'url.git@github.com:acme/.insteadOf', 'gh-acme:'])

    const raw = await listGitRemotes(project)
    expect(raw).toEqual([
      { name: 'origin', url: 'https://source.tanstack.com/@acme/widgets.git' },
      { name: 'github', url: 'git@github.com:acme/widgets.git' },
    ])

    const deps = createLiveSourceControlResolutionDeps(resolutionPreferences(memoryAccess().access))
    const resolved = await resolveSourceControlRemotes(
      { workingPath: project, projectPath: project },
      deps,
    )
    expect(
      resolved.map((entry) => ({
        remoteName: entry.remote.name,
        repository: entry.repository,
      })),
    ).toEqual([
      { remoteName: 'origin', repository: SOURCE_WIDGETS },
      { remoteName: 'github', repository: GITHUB_WIDGETS },
    ])
  })

  // Regression guard (#702): adopting a pull request ref through a matched non-origin remote
  // fetches refs/pull/<n>/head from that remote even when origin has no matching ref.
  it('fetches a pull request ref through a matched non-origin remote', async () => {
    const root = await temporaryTestDirectory('ow-multi-remote-adopt-')
    const bareOrigin = path.join(root, 'origin.git')
    const bareGithub = path.join(root, 'github.git')
    await git(root, ['init', '--bare', '--initial-branch=main', bareOrigin])
    await git(root, ['init', '--bare', '--initial-branch=main', bareGithub])

    const author = await initRepo(root, 'author')
    await git(author, ['remote', 'add', 'github', bareGithub])
    await git(author, ['checkout', '-b', 'fork-head'])
    await writeFile(path.join(author, 'pr.txt'), 'fork commit\n')
    await git(author, ['add', '--all'])
    await git(author, ['commit', '--quiet', '-m', 'fork commit'])
    const forkCommit = await git(author, ['rev-parse', 'HEAD'])
    await git(author, ['push', '--quiet', 'github', 'main', 'fork-head:refs/pull/42/head'])

    const project = await initRepo(root, 'project')
    await git(project, ['remote', 'add', 'origin', bareOrigin])
    await git(project, ['remote', 'add', 'github', bareGithub])

    const result = await fetchChangeRequestRef(
      project,
      'github',
      'https://github.com/acme/widgets/pull/42',
      { credential: null, advice: null },
    )
    expect(result).toEqual({ ok: true, reference: 'refs/openwaggle/change-requests/42' })
    expect(await git(project, ['rev-parse', 'refs/openwaggle/change-requests/42'])).toBe(forkCommit)
  })

  // Regression guard (#702 Round 1 review): leading-dash remote names (flag-injection risk) and
  // unrecognised/URL-less sibling remotes are skipped cleanly without hiding valid remotes.
  it('skips leading-dash, URL-less, and unrecognised sibling remotes while resolving github', async () => {
    const root = await temporaryTestDirectory('ow-multi-remote-siblings-')
    const project = await initRepo(root, 'widgets')
    await git(project, ['config', 'remote.--upload-pack=evil.url', 'git@github.com:acme/evil.git'])
    await git(project, ['config', 'remote.url-less.fetch', '+refs/heads/*:refs/remotes/url-less/*'])
    await git(project, ['remote', 'add', 'local-backup', '/srv/git/widgets.git'])
    await git(project, ['remote', 'add', 'github', 'git@github.com:acme/widgets.git'])

    const raw = await listGitRemotes(project)
    expect(raw.map((entry) => entry.name)).not.toContain('--upload-pack=evil')
    expect(raw.map((entry) => entry.name)).toContain('github')

    const deps = createLiveSourceControlResolutionDeps(resolutionPreferences(memoryAccess().access))
    const resolved = await resolveSourceControlRemotes(
      { workingPath: project, projectPath: project },
      deps,
    )
    expect(
      resolved.map((entry) => ({ remoteName: entry.remote.name, repository: entry.repository })),
    ).toEqual([{ remoteName: 'github', repository: GITHUB_WIDGETS }])
  })
})
