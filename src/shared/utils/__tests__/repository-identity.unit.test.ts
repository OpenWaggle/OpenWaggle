import { describe, expect, it } from 'vitest'
import { type GitRemote, repositoryIdentityOf } from '../repository-identity'

const COMMON = '/work/app/.git'

function identityOfOrigin(url: string) {
  return repositoryIdentityOf([{ name: 'origin', url }], COMMON)
}

describe('repositoryIdentityOf', () => {
  it.each([
    { form: 'HTTPS', url: 'https://github.com/openwaggle/app.git' },
    { form: 'HTTPS without .git', url: 'https://github.com/openwaggle/app' },
    { form: 'HTTPS with a trailing slash', url: 'https://github.com/openwaggle/app.git/' },
    { form: 'HTTPS with credentials', url: 'https://user:token@github.com/openwaggle/app.git' },
    { form: 'HTTPS on its port', url: 'https://github.com:443/openwaggle/app' },
    { form: 'HTTP', url: 'http://github.com/openwaggle/app' },
    { form: 'an uppercase host', url: 'https://GitHub.COM/openwaggle/app.git' },
    { form: 'a host with a trailing dot', url: 'https://github.com./openwaggle/app' },
    { form: 'a query and a fragment', url: 'https://github.com/openwaggle/app.git?x=1#y' },
    { form: 'doubled slashes', url: 'https://github.com//openwaggle//app.git' },
    { form: 'surrounding spaces', url: '  https://github.com/openwaggle/app  ' },
    { form: 'SCP-like SSH', url: 'git@github.com:openwaggle/app.git' },
    { form: 'SCP-like SSH with an uppercase host', url: 'git@GITHUB.com:openwaggle/app' },
    { form: 'SCP-like SSH with no user', url: 'github.com:openwaggle/app.git' },
    { form: 'an ssh:// URL', url: 'ssh://git@github.com/openwaggle/app.git' },
    { form: 'an ssh:// URL with a port', url: 'ssh://git@github.com:22/openwaggle/app.git' },
    { form: 'an uppercase scheme', url: 'SSH://git@github.com/openwaggle/app' },
    { form: 'git+ssh://', url: 'git+ssh://git@github.com/openwaggle/app.git' },
    { form: 'ssh+git://', url: 'ssh+git://git@github.com/openwaggle/app.git' },
    { form: 'git://', url: 'git://github.com/openwaggle/app.git' },
    { form: 'an uppercase .GIT', url: 'https://github.com/openwaggle/app.GIT' },
  ])('reads $form as the same repository', ({ url }) => {
    expect(identityOfOrigin(url)).toEqual({ kind: 'remote', remote: 'github.com/openwaggle/app' })
  })

  it.each([
    {
      form: 'a nested group',
      url: 'git@gitlab.com:group/sub/app.git',
      key: 'gitlab.com/group/sub/app',
    },
    {
      form: 'an escaped path',
      url: 'https://host.test/team/my%20app',
      key: 'host.test/team/my app',
    },
    { form: 'a home path', url: 'ssh://host.test/~ana/app.git', key: 'host.test/~ana/app' },
    { form: 'an IPv6 host', url: 'ssh://git@[2001:DB8::1]/app.git', key: '2001:db8::1/app' },
    { form: 'a bracketed SCP host', url: 'git@[2001:db8::1]:app.git', key: '2001:db8::1/app' },
    {
      form: 'a path in other case',
      url: 'https://github.com/OpenWaggle/App',
      key: 'github.com/OpenWaggle/App',
    },
    {
      form: 'a name ending in .git twice',
      url: 'https://host.test/a/app.git.git',
      key: 'host.test/a/app.git',
    },
  ])('keeps the repository path of $form', ({ url, key }) => {
    expect(identityOfOrigin(url)).toEqual({ kind: 'remote', remote: key })
  })

  it.each([
    { form: 'a local path', url: '/srv/git/app.git' },
    { form: 'a relative path', url: '../app.git' },
    { form: 'a Windows drive path', url: 'C:/repositories/app.git' },
    { form: 'a Windows backslash path', url: 'C:\\repositories\\app' },
    { form: 'a file:// URL', url: 'file:///srv/git/app.git' },
    { form: 'a remote helper', url: 'ext::ssh -i key host.test %S app' },
    { form: 'a codecommit helper', url: 'codecommit::us-east-1://app' },
    { form: 'an unknown scheme', url: 'svn://host.test/app' },
    { form: 'a host with no path', url: 'https://github.com/' },
    { form: 'a path of only .git', url: 'git@host.test:.git' },
    { form: 'an empty URL', url: '' },
  ])('gives no remote identity for $form', ({ url }) => {
    expect(identityOfOrigin(url)).toEqual({ kind: 'local', commonDirectory: COMMON })
  })

  it.each<{ rule: string; remotes: GitRemote[]; key: string }>([
    {
      rule: 'origin before any other name',
      remotes: [
        { name: 'a', url: 'https://host.test/a/app' },
        { name: 'upstream', url: 'https://host.test/canonical/app' },
        { name: 'origin', url: 'https://host.test/fork/app' },
      ],
      key: 'host.test/fork/app',
    },
    {
      rule: 'the first name in code point order without an origin',
      remotes: [
        { name: 'upstream', url: 'https://host.test/canonical/app' },
        { name: 'Zeta', url: 'https://host.test/zeta/app' },
        { name: 'fork', url: 'https://host.test/fork/app' },
      ],
      key: 'host.test/zeta/app',
    },
    {
      rule: 'the next remote when origin is a local path',
      remotes: [
        { name: 'origin', url: '/srv/git/app.git' },
        { name: 'upstream', url: 'git@host.test:canonical/app.git' },
      ],
      key: 'host.test/canonical/app',
    },
  ])('picks $rule', ({ remotes, key }) => {
    expect(repositoryIdentityOf(remotes, COMMON)).toEqual({ kind: 'remote', remote: key })
    expect(repositoryIdentityOf(remotes.toReversed(), COMMON)).toEqual({
      kind: 'remote',
      remote: key,
    })
  })

  it('knows a repository with no remotes by its common git directory', () => {
    expect(repositoryIdentityOf([], COMMON)).toEqual({ kind: 'local', commonDirectory: COMMON })
  })
})
