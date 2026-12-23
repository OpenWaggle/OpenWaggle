import { describe, expect, it } from 'vitest'
import {
  type EnvironmentRepositoryIdentity,
  type GitRemote,
  type RepositoryIdentity,
  repositoryIdentityOf,
  sameRepository,
} from '../repository-identity'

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
      url: 'https://git.example.org/team/my%20app',
      key: 'git.example.org/team/my app',
    },
    {
      form: 'a home path',
      url: 'ssh://git.example.org/~ana/app.git',
      key: '~ana@git.example.org/app',
    },
    { form: 'an IPv6 host', url: 'ssh://git@[2001:DB8::1]/app.git', key: '[2001:db8::1]/app' },
    {
      form: 'a bracketed SCP host',
      url: 'git@[2001:db8::1]:app.git',
      key: '~git@[2001:db8::1]/app',
    },
    {
      form: 'an HTTPS port',
      url: 'https://git.example.org:8443/a/app',
      key: 'git.example.org:8443/a/app',
    },
    {
      form: 'an SSH port',
      url: 'ssh://git@git.example.org:2222/a/app',
      key: 'git.example.org:2222/a/app',
    },
    {
      form: 'an IPv6 host and port',
      url: 'ssh://git@[2001:db8::1]:2222/app',
      key: '[2001:db8::1]:2222/app',
    },
    {
      form: "git://'s default port",
      url: 'git://git.example.org:9418/a/app',
      key: 'git.example.org/a/app',
    },
    {
      form: "HTTP on HTTPS's port",
      url: 'http://git.example.org:443/a/app',
      key: 'git.example.org:443/a/app',
    },
    {
      form: 'a path in other case',
      url: 'https://github.com/OpenWaggle/App',
      key: 'github.com/OpenWaggle/App',
    },
    {
      form: 'a name ending in .git twice',
      url: 'https://git.example.org/a/app.git.git',
      key: 'git.example.org/a/app.git',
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
    { form: 'a remote helper', url: 'ext::ssh -i key git.example.org %S app' },
    { form: 'a codecommit helper', url: 'codecommit::us-east-1://app' },
    { form: 'an unknown scheme', url: 'svn://git.example.org/app' },
    { form: 'a host with no path', url: 'https://github.com/' },
    { form: 'a path of only .git', url: 'git@git.example.org:.git' },
    { form: 'an empty URL', url: '' },
  ])('gives no remote identity for $form', ({ url }) => {
    expect(identityOfOrigin(url)).toEqual({ kind: 'local', commonDirectory: COMMON })
  })

  it('is known by origin, whatever other remotes it has', () => {
    const remotes: GitRemote[] = [
      { name: 'a', url: 'https://git.example.org/a/app' },
      { name: 'upstream', url: 'https://git.example.org/canonical/app' },
      { name: 'origin', url: 'https://git.example.org/fork/app' },
    ]
    for (const listed of [remotes, remotes.toReversed()]) {
      expect(repositoryIdentityOf(listed, COMMON)).toEqual({
        kind: 'remote',
        remote: 'git.example.org/fork/app',
      })
    }
  })

  // Two projects made from one template both name it; another remote must not merge them.
  it.each<{ case: string; remotes: GitRemote[] }>([
    {
      case: 'no origin',
      remotes: [
        { name: 'upstream', url: 'https://git.example.org/template/app' },
        { name: 'fork', url: 'https://git.example.org/fork/app' },
      ],
    },
    {
      case: 'an origin at a local path',
      remotes: [
        { name: 'origin', url: '/srv/git/app.git' },
        { name: 'upstream', url: 'https://git.example.org/template/app' },
      ],
    },
    {
      case: 'an origin on a per-machine host',
      remotes: [
        { name: 'origin', url: 'ssh://localhost/srv/app' },
        { name: 'upstream', url: 'https://git.example.org/template/app' },
      ],
    },
  ])('has no remote identity with $case', ({ remotes }) => {
    expect(repositoryIdentityOf(remotes, COMMON)).toEqual({
      kind: 'local',
      commonDirectory: COMMON,
    })
  })

  // `git@github.com:owner/repo` is GitHub's `owner/repo`, not a folder in the git login's home.
  it.each(['github.com', 'gitlab.com', 'bitbucket.org', 'codeberg.org'])(
    'reads an SCP-like path on %s as its HTTPS path',
    (host) => {
      const https = identityOfOrigin(`https://${host}/team/app.git`)
      expect(https).toEqual({ kind: 'remote', remote: `${host}/team/app` })
      expect(identityOfOrigin(`git@${host}:team/app.git`)).toEqual(https)
      expect(identityOfOrigin(`ssh://git@${host}/team/app.git`)).toEqual(https)
    },
  )

  // On any other host `host:team/app` is in the login's home folder, `ssh://host/team/app` is not.
  it.each([
    {
      form: 'SCP-like',
      url: 'git@git.example.com:team/app.git',
      key: '~git@git.example.com/team/app',
    },
    {
      form: 'SCP-like in home',
      url: 'ana@git.example.com:~git/team/app',
      key: '~git@git.example.com/team/app',
    },
    {
      form: 'ssh:// in home',
      url: 'ssh://git@git.example.com/~/team/app',
      key: '~git@git.example.com/team/app',
    },
    {
      form: 'ssh:// in a named home',
      url: 'ssh://git.example.com/~git/team/app',
      key: '~git@git.example.com/team/app',
    },
    {
      form: 'ssh:// absolute',
      url: 'ssh://git@git.example.com/team/app',
      key: 'git.example.com/team/app',
    },
    {
      form: 'SCP-like absolute',
      url: 'git@git.example.com:/team/app',
      key: 'git.example.com/team/app',
    },
    { form: 'HTTPS', url: 'https://git.example.com/team/app', key: 'git.example.com/team/app' },
    {
      form: 'HTTPS under ~',
      url: 'https://git.example.com/~git/team/app',
      key: 'git.example.com/~git/team/app',
    },
    {
      form: 'another login',
      url: 'ana@git.example.com:team/app',
      key: '~ana@git.example.com/team/app',
    },
  ])('keeps the home of $form on a self-hosted server', ({ url, key }) => {
    expect(identityOfOrigin(url)).toEqual({ kind: 'remote', remote: key })
  })

  // The login then comes from each computer's user name or ssh_config.
  it.each([
    'git.example.com:team/app',
    'ssh://git.example.com/~/team/app',
    'git@git.example.com:~',
  ])('gives no remote identity to %s, in a home with no login named', (url) => {
    expect(identityOfOrigin(url)).toEqual({ kind: 'local', commonDirectory: COMMON })
  })

  // Two servers on one host, one per port, hold different repositories under the same path.
  it.each([
    {
      ports: 'two HTTPS ports',
      a: 'https://git.example.org:8443/a/app',
      b: 'https://git.example.org:8080/a/app',
    },
    {
      ports: 'an SSH port and the default',
      a: 'ssh://git.example.org:2222/a/app',
      b: 'ssh://git.example.org/a/app',
    },
    {
      ports: 'an HTTPS port and HTTPS',
      a: 'https://git.example.org:8443/a/app',
      b: 'https://git.example.org/a/app',
    },
  ])('keeps remotes on $ports apart', ({ a, b }) => {
    expect(identityOfOrigin(a)).not.toEqual(identityOfOrigin(b))
  })

  it('knows a repository with no remotes by its common git directory', () => {
    expect(repositoryIdentityOf([], COMMON)).toEqual({ kind: 'local', commonDirectory: COMMON })
  })
})

describe('sameRepository', () => {
  const APP: RepositoryIdentity = { kind: 'remote', remote: 'git.example.org/team/app' }
  const OTHER: RepositoryIdentity = { kind: 'remote', remote: 'git.example.org/team/other' }
  const LOCAL: RepositoryIdentity = { kind: 'local', commonDirectory: '/srv/app/.git' }
  const ELSEWHERE: RepositoryIdentity = { kind: 'local', commonDirectory: '/srv/other/.git' }

  function on(environmentId: string, identity: EnvironmentRepositoryIdentity['identity']) {
    return { environmentId, identity }
  }

  it.each([
    {
      pair: 'one remote on two Environments',
      a: on('laptop', APP),
      b: on('server', APP),
      same: true,
    },
    { pair: 'two remotes', a: on('laptop', APP), b: on('laptop', OTHER), same: false },
    {
      pair: 'one local folder on one Environment',
      a: on('laptop', LOCAL),
      b: on('laptop', LOCAL),
      same: true,
    },
    // Two copies of one virtual machine hold a repository at the same path.
    {
      pair: 'one local path on two Environments',
      a: on('laptop', LOCAL),
      b: on('vm-copy', LOCAL),
      same: false,
    },
    { pair: 'two local folders', a: on('laptop', LOCAL), b: on('laptop', ELSEWHERE), same: false },
    {
      pair: 'a remote and a local identity',
      a: on('laptop', APP),
      b: on('laptop', LOCAL),
      same: false,
    },
    {
      pair: 'two folders with no identity',
      a: on('laptop', null),
      b: on('laptop', null),
      same: false,
    },
  ])('answers $same for $pair', ({ a, b, same }) => {
    expect(sameRepository(a, b)).toBe(same)
    expect(sameRepository(b, a)).toBe(same)
  })
})
