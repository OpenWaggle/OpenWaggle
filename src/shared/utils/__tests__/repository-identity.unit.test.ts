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
  it('is known by origin, whatever other remotes it has', () => {
    const remotes: GitRemote[] = [
      { name: 'a', url: 'https://git.example.org/a/app' },
      { name: 'upstream', url: 'https://git.example.org/canonical/app' },
      { name: 'origin', url: 'https://git.example.org/fork/app' },
    ]
    for (const listed of [remotes, remotes.toReversed()]) {
      expect(repositoryIdentityOf(listed, COMMON)).toEqual({
        kind: 'remote',
        remote: 'http:git.example.org/fork/app',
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

  // A hosted name is the hosted provider only on its scheme's default port; on another port it
  // may be any server, so it is keyed as a self-hosted one: family first and `.git` kept.
  it.each([
    { url: 'https://github.com:8443/o/app', key: 'http:github.com:8443/o/app' },
    { url: 'ssh://git@github.com:8443/o/app.git', key: 'ssh:github.com:8443/o/app.git' },
    { url: 'git://github.com:9419/o/app', key: 'git:github.com:9419/o/app' },
    { url: 'ssh://git@gitlab.com:2222/~ana/app', key: 'ssh:~ana@gitlab.com:2222/app' },
    { url: 'https://github.com:443/o/app.git', key: 'github.com/o/app' },
    { url: 'ssh://git@github.com:22/o/app', key: 'github.com/o/app' },
    { url: 'git://github.com:9418/o/app.git', key: 'github.com/o/app' },
  ])('keys $url as $key', ({ url, key }) => {
    expect(identityOfOrigin(url)).toEqual({ kind: 'remote', remote: key })
  })

  // `git@github.com:owner/repo` is GitHub's `owner/repo`, not a folder in the git login's home.
  it.each(['github.com', 'gitlab.com', 'bitbucket.org', 'codeberg.org'])(
    'reads an SCP-like path on %s as its HTTPS path',
    (host) => {
      const https = identityOfOrigin(`https://${host}/team/app.git`)
      expect(https).toEqual({ kind: 'remote', remote: `${host}/team/app` })
      expect(identityOfOrigin(`git@${host}:team/app.git`)).toEqual(https)
      expect(identityOfOrigin(`ssh://git@${host}/team/app.git`)).toEqual(https)
      // The hosted providers serve `app` and `app.git` as one repository.
      expect(identityOfOrigin(`https://${host}/team/app`)).toEqual(https)
      expect(identityOfOrigin(`git@${host}:team/app`)).toEqual(https)
      expect(identityOfOrigin(`ssh://git@${host}/team/app`)).toEqual(https)
    },
  )

  // A self-hosted server may hold both `app` and `app.git`: Git answers `app` with `app.git`
  // only when there is no `app`, so the two names can be two repositories.
  it.each([
    { a: 'https://git.example.com/a/app.git', key: 'http:git.example.com/a/app.git' },
    { a: 'ssh://git@git.example.com/a/app.git', key: 'ssh:git.example.com/a/app.git' },
    { a: 'git@git.example.com:/a/app.git', key: 'ssh:git.example.com/a/app.git' },
    { a: 'git://git.example.com/a/app.git', key: 'git:git.example.com/a/app.git' },
  ])('keeps .git in $a on a self-hosted server', ({ a, key }) => {
    expect(identityOfOrigin(a)).toEqual({ kind: 'remote', remote: key })
    expect(identityOfOrigin(a.replace(/\.git$/u, ''))).toEqual({
      kind: 'remote',
      remote: key.replace(/\.git$/u, ''),
    })
  })

  // On a self-hosted server an HTTPS path is a route and an SSH path a folder on its disk.
  it.each([
    { url: 'https://git.example.com/foo/bar', key: 'http:git.example.com/foo/bar' },
    { url: 'http://git.example.com/foo/bar', key: 'http:git.example.com/foo/bar' },
    { url: 'ssh://git@git.example.com/foo/bar', key: 'ssh:git.example.com/foo/bar' },
    { url: 'git@git.example.com:/foo/bar', key: 'ssh:git.example.com/foo/bar' },
    { url: 'git+ssh://git@git.example.com/foo/bar', key: 'ssh:git.example.com/foo/bar' },
    { url: 'ssh+git://git@git.example.com/foo/bar', key: 'ssh:git.example.com/foo/bar' },
    { url: 'git://git.example.com/foo/bar', key: 'git:git.example.com/foo/bar' },
  ])('keys $url by its transport family as $key', ({ url, key }) => {
    expect(identityOfOrigin(url)).toEqual({ kind: 'remote', remote: key })
  })

  // On any other host `host:team/app` is in the login's home folder, `ssh://host/team/app` is not.
  it.each([
    {
      form: 'SCP-like',
      url: 'git@git.example.com:team/app',
      key: 'ssh:~git@git.example.com/team/app',
    },
    {
      form: 'SCP-like in home',
      url: 'ana@git.example.com:~git/team/app',
      key: 'ssh:~git@git.example.com/team/app',
    },
    {
      form: 'ssh:// in home',
      url: 'ssh://git@git.example.com/~/team/app',
      key: 'ssh:~git@git.example.com/team/app',
    },
    {
      form: 'ssh:// in a named home',
      url: 'ssh://git.example.com/~git/team/app',
      key: 'ssh:~git@git.example.com/team/app',
    },
    {
      form: 'ssh:// absolute',
      url: 'ssh://git@git.example.com/team/app',
      key: 'ssh:git.example.com/team/app',
    },
    {
      form: 'SCP-like absolute',
      url: 'git@git.example.com:/team/app',
      key: 'ssh:git.example.com/team/app',
    },
    {
      form: 'HTTPS',
      url: 'https://git.example.com/team/app',
      key: 'http:git.example.com/team/app',
    },
    {
      form: 'another login',
      url: 'ana@git.example.com:team/app',
      key: 'ssh:~ana@git.example.com/team/app',
    },
  ])('keeps the home of $form on a self-hosted server', ({ url, key }) => {
    expect(identityOfOrigin(url)).toEqual({ kind: 'remote', remote: key })
  })

  // The login then comes from each computer's user name or ssh_config.
  it.each([
    'git.example.com:team/app',
    'ssh://git.example.com/~/team/app',
    'git@git.example.com:~',
    'https://git.example.com/~git/team/app',
  ])('gives no remote identity to %s, in a home with no login named or over HTTPS', (url) => {
    expect(identityOfOrigin(url)).toEqual({ kind: 'local', commonDirectory: COMMON })
  })

  // Two servers on one host, one per port, hold different repositories under the same path.
  it.each([
    {
      ports: 'two HTTPS ports',
      a: { url: 'https://git.example.org:8443/a/app', key: 'http:git.example.org:8443/a/app' },
      b: { url: 'https://git.example.org:8080/a/app', key: 'http:git.example.org:8080/a/app' },
    },
    {
      ports: 'an SSH port and the default',
      a: { url: 'ssh://git.example.org:2222/a/app', key: 'ssh:git.example.org:2222/a/app' },
      b: { url: 'ssh://git.example.org/a/app', key: 'ssh:git.example.org/a/app' },
    },
    {
      ports: 'an HTTPS port and HTTPS',
      a: { url: 'https://git.example.org:8443/a/app', key: 'http:git.example.org:8443/a/app' },
      b: { url: 'https://git.example.org/a/app', key: 'http:git.example.org/a/app' },
    },
  ])('keeps remotes on $ports apart', ({ a, b }) => {
    expect(identityOfOrigin(a.url)).toEqual({ kind: 'remote', remote: a.key })
    expect(identityOfOrigin(b.url)).toEqual({ kind: 'remote', remote: b.key })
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
