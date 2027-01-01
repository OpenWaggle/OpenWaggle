import { describe, expect, it } from 'vitest'
import {
  githubOwnerFromRemoteUrl,
  gitDirFromPointerFile,
  originUrlFromGitConfig,
} from '../git-origin'

describe('githubOwnerFromRemoteUrl', () => {
  it.each([
    ['git@github.com:OpenWaggle/OpenWaggle.git', 'OpenWaggle'],
    ['https://github.com/OpenWaggle/OpenWaggle', 'OpenWaggle'],
    ['https://github.com/OpenWaggle/OpenWaggle.git', 'OpenWaggle'],
    ['https://user:token@github.com/some-org/repo.git', 'some-org'],
    ['ssh://git@github.com/some-org/repo.git', 'some-org'],
    ['ssh://git@ssh.github.com:443/some-org/repo.git', 'some-org'],
    ['https://GitHub.com/Mixed/Repo.git', 'Mixed'],
  ])('reads the owner of %s', (remote, owner) => {
    expect(githubOwnerFromRemoteUrl(remote)).toBe(owner)
  })

  it.each([
    'git@gitlab.com:group/repo.git',
    'https://source.tanstack.com/@OpenWaggle/OpenWaggle.git',
    'git@bitbucket.org:team/repo.git',
    'https://github.example.com/org/repo.git',
    'https://evil.test/github.com/org/repo.git',
    'git@github.com:a/b/c.git',
    'https://github.com/-bad-owner-/repo',
    '/Users/me/repos/local',
    '',
  ])('gives nothing for %s', (remote) => {
    expect(githubOwnerFromRemoteUrl(remote)).toBeNull()
  })
})

describe('originUrlFromGitConfig', () => {
  it('reads the origin url and ignores other remotes', () => {
    const config = [
      '[core]',
      '\trepositoryformatversion = 0',
      '[remote "upstream"]',
      '\turl = git@github.com:other/fork.git',
      '[remote "origin"]',
      '\t# a comment',
      '\turl = git@github.com:OpenWaggle/OpenWaggle.git',
      '\tfetch = +refs/heads/*:refs/remotes/origin/*',
    ].join('\n')

    expect(originUrlFromGitConfig(config)).toBe('git@github.com:OpenWaggle/OpenWaggle.git')
  })

  it('gives nothing when there is no origin', () => {
    expect(
      originUrlFromGitConfig('[remote "upstream"]\n\turl = git@github.com:a/b.git\n'),
    ).toBeNull()
  })

  it('reads CRLF files and quoted values', () => {
    expect(
      originUrlFromGitConfig('[remote "origin"]\r\n\turl = "https://github.com/a/b"\r\n'),
    ).toBe('https://github.com/a/b')
  })

  it('reads a url on the header line', () => {
    expect(originUrlFromGitConfig('[remote "origin"] url = git@github.com:a/b.git')).toBe(
      'git@github.com:a/b.git',
    )
  })

  // Regression: `\s*(?<rest>.*)$` backtracked quadratically before a lone \r (PR #825 review, P1).
  it.each([
    ['a url line', `[remote "origin"]\nurl =${' '.repeat(1024 * 1024)}b\rc`],
    ['a header line', `[remote "origin"]${' '.repeat(1024 * 1024)}b\rc`],
  ])('reads %s of a hostile 1 MB config in linear time', (_case, config) => {
    const start = performance.now()
    originUrlFromGitConfig(config)
    expect(performance.now() - start).toBeLessThan(1_000)
  })
})

describe('gitDirFromPointerFile', () => {
  it('reads the folder a linked worktree points to', () => {
    expect(gitDirFromPointerFile('gitdir: /repo/.git/worktrees/feature\n')).toBe(
      '/repo/.git/worktrees/feature',
    )
  })

  it('gives nothing for a file that is no pointer', () => {
    expect(gitDirFromPointerFile('hello')).toBeNull()
    expect(gitDirFromPointerFile('gitdir:   \n')).toBeNull()
  })
})
