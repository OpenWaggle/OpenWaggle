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
    { form: 'an IPv6 host', url: 'ssh://git@[2001:DB8::1]/app.git', key: '[2001:db8::1]/app' },
    { form: 'a bracketed SCP host', url: 'git@[2001:db8::1]:app.git', key: '[2001:db8::1]/app' },
    { form: 'an HTTPS port', url: 'https://host.test:8443/a/app', key: 'host.test:8443/a/app' },
    { form: 'an SSH port', url: 'ssh://git@host.test:2222/a/app', key: 'host.test:2222/a/app' },
    {
      form: 'an IPv6 host and port',
      url: 'ssh://git@[2001:db8::1]:2222/app',
      key: '[2001:db8::1]:2222/app',
    },
    { form: "git://'s default port", url: 'git://host.test:9418/a/app', key: 'host.test/a/app' },
    { form: "HTTP on HTTPS's port", url: 'http://host.test:443/a/app', key: 'host.test:443/a/app' },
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

  it('is known by origin, whatever other remotes it has', () => {
    const remotes: GitRemote[] = [
      { name: 'a', url: 'https://host.test/a/app' },
      { name: 'upstream', url: 'https://host.test/canonical/app' },
      { name: 'origin', url: 'https://host.test/fork/app' },
    ]
    for (const listed of [remotes, remotes.toReversed()]) {
      expect(repositoryIdentityOf(listed, COMMON)).toEqual({
        kind: 'remote',
        remote: 'host.test/fork/app',
      })
    }
  })

  // Two projects made from one template both name it; another remote must not merge them.
  it.each<{ case: string; remotes: GitRemote[] }>([
    {
      case: 'no origin',
      remotes: [
        { name: 'upstream', url: 'https://host.test/template/app' },
        { name: 'fork', url: 'https://host.test/fork/app' },
      ],
    },
    {
      case: 'an origin at a local path',
      remotes: [
        { name: 'origin', url: '/srv/git/app.git' },
        { name: 'upstream', url: 'https://host.test/template/app' },
      ],
    },
    {
      case: 'an origin on a per-machine host',
      remotes: [
        { name: 'origin', url: 'ssh://localhost/srv/app' },
        { name: 'upstream', url: 'https://host.test/template/app' },
      ],
    },
  ])('has no remote identity with $case', ({ remotes }) => {
    expect(repositoryIdentityOf(remotes, COMMON)).toEqual({
      kind: 'local',
      commonDirectory: COMMON,
    })
  })

  const FORMS = [
    (host: string) => `https://${host}/team/app.git`,
    (host: string) => `http://${host}:8080/team/app`,
    (host: string) => `ssh://git@${host}/team/app.git`,
    (host: string) => `git+ssh://${host}:2222/team/app`,
    (host: string) => `git://${host}/team/app`,
    (host: string) => `git@${host}:team/app.git`,
  ]

  // Each of these names another machine, or this one, on each Environment.
  it.each([
    'localhost',
    'LocalHost',
    'localhost.',
    'git.localhost',
    '127.0.0.1',
    '127.1',
    '127.255.0.9',
    '2130706433',
    '0x7f000001',
    '0177.0.0.1',
    '0.0.0.0',
    '[::1]',
    '[::]',
    '[::ffff:127.0.0.1]',
    '[::ffff:7f00:1]',
    '[::ffff:192.168.1.2]',
    'gitserver',
    'work',
    '10.0.0.5',
    '172.16.4.1',
    '192.168.1.10',
    '100.64.0.1',
    '169.254.1.1',
    '[fe80::1]',
    '[fd12:3456::1]',
    'nas.local',
    'git.internal',
    'box.lan',
    'box.localdomain',
    'nas.home.arpa',
  ])('gives no remote identity on host %s', (host) => {
    for (const form of FORMS) {
      expect(identityOfOrigin(form(host))).toEqual({ kind: 'local', commonDirectory: COMMON })
    }
  })

  it.each([
    { host: 'git.example.com', key: 'git.example.com' },
    { host: '203.0.113.7', key: '203.0.113.7' },
    { host: '100.128.0.1', key: '100.128.0.1' },
    { host: '[2001:db8::7]', key: '[2001:db8::7]' },
    { host: '[::ffff:203.0.113.7]', key: '[::ffff:cb00:7107]' },
    { host: 'bücher.example', key: 'xn--bcher-kva.example' },
  ])('keeps a remote identity on host $host', ({ host, key }) => {
    const keys = FORMS.map((form) => identityOfOrigin(form(host)))
    expect(keys[0]).toEqual({ kind: 'remote', remote: `${key}/team/app` })
    expect(keys[2]).toEqual(keys[0])
    expect(keys[3]).toEqual({ kind: 'remote', remote: `${key}:2222/team/app` })
  })

  // Two servers on one host, one per port, hold different repositories under the same path.
  it.each([
    {
      ports: 'two HTTPS ports',
      a: 'https://host.test:8443/a/app',
      b: 'https://host.test:8080/a/app',
    },
    {
      ports: 'an SSH port and the default',
      a: 'ssh://host.test:2222/a/app',
      b: 'ssh://host.test/a/app',
    },
    {
      ports: 'an HTTPS port and HTTPS',
      a: 'https://host.test:8443/a/app',
      b: 'https://host.test/a/app',
    },
  ])('keeps remotes on $ports apart', ({ a, b }) => {
    expect(identityOfOrigin(a)).not.toEqual(identityOfOrigin(b))
  })

  it('knows a repository with no remotes by its common git directory', () => {
    expect(repositoryIdentityOf([], COMMON)).toEqual({ kind: 'local', commonDirectory: COMMON })
  })
})

describe('sameRepository', () => {
  const APP: RepositoryIdentity = { kind: 'remote', remote: 'host.test/team/app' }
  const OTHER: RepositoryIdentity = { kind: 'remote', remote: 'host.test/team/other' }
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
