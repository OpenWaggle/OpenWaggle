import { describe, expect, it } from 'vitest'
import { repositoryIdentityOf } from '../repository-identity'

const COMMON = '/work/app/.git'
const LOCAL = { kind: 'local', commonDirectory: COMMON }

function identityOfOrigin(url: string) {
  return repositoryIdentityOf([{ name: 'origin', url }], COMMON)
}

// The grammar fails closed: only a plain, canonical remote gets a key, and the key is exact.
describe('the remotes a Repository identity accepts', () => {
  it.each([
    { url: 'https://github.com/openwaggle/app.git', key: 'github.com/openwaggle/app' },
    { url: 'https://github.com/openwaggle/app', key: 'github.com/openwaggle/app' },
    { url: 'https://github.com/openwaggle/app.git/', key: 'github.com/openwaggle/app' },
    { url: 'https://github.com/openwaggle/app.GIT', key: 'github.com/openwaggle/app.GIT' },
    { url: 'git@github.com:openwaggle/app.Git', key: 'github.com/openwaggle/app.Git' },
    { url: 'https://github.com:443/openwaggle/app', key: 'github.com/openwaggle/app' },
    { url: 'https://user@github.com/openwaggle/app', key: 'github.com/openwaggle/app' },
    { url: 'https://GitHub.COM/openwaggle/app.git', key: 'github.com/openwaggle/app' },
    { url: 'https://github.com./openwaggle/app', key: 'github.com/openwaggle/app' },
    { url: 'http://github.com/openwaggle/app', key: 'github.com/openwaggle/app' },
    { url: 'git://github.com/openwaggle/app.git', key: 'github.com/openwaggle/app' },
    { url: 'ssh://git@github.com/openwaggle/app.git', key: 'github.com/openwaggle/app' },
    { url: 'ssh://git@github.com:22/openwaggle/app.git', key: 'github.com/openwaggle/app' },
    { url: 'git+ssh://git@github.com/openwaggle/app.git', key: 'github.com/openwaggle/app' },
    { url: 'ssh+git://git@github.com/openwaggle/app.git', key: 'github.com/openwaggle/app' },
    { url: 'git@github.com:openwaggle/app.git', key: 'github.com/openwaggle/app' },
    { url: 'git@GITHUB.com:openwaggle/app', key: 'github.com/openwaggle/app' },
    { url: 'git@github.com:/openwaggle/app', key: 'github.com/openwaggle/app' },
    { url: 'git@gitlab.com:group/sub/app.git', key: 'gitlab.com/group/sub/app' },
    { url: 'https://github.com/OpenWaggle/App', key: 'github.com/OpenWaggle/App' },
    { url: 'https://github.com/o/my_app-1.2', key: 'github.com/o/my_app-1.2' },
    { url: 'https://github.com/o/.config', key: 'github.com/o/.config' },
    { url: 'https://github.com/o/app.git.git', key: 'github.com/o/app.git' },
    { url: 'https://git.example.org/a/app.git.git', key: 'http:git.example.org/a/app.git.git' },
    { url: 'https://git.example.org:8443/a/app', key: 'http:git.example.org:8443/a/app' },
    { url: 'http://git.example.org:443/a/app', key: 'http:git.example.org:443/a/app' },
    { url: 'git://git.example.org:9418/a/app', key: 'git:git.example.org/a/app' },
    { url: 'ssh://git@git.example.org:2222/a/app', key: 'ssh:git.example.org:2222/a/app' },
    { url: 'ssh://git.example.org/~ana/app.git', key: 'ssh:~ana@git.example.org/app.git' },
    { url: 'ssh://git@git.example.org/~/app', key: 'ssh:~git@git.example.org/app' },
    { url: 'git@git.example.org:app.git', key: 'ssh:~git@git.example.org/app.git' },
    { url: 'ana@git.example.org:~git/app', key: 'ssh:~git@git.example.org/app' },
    { url: 'git@git.example.org:/srv/app', key: 'ssh:git.example.org/srv/app' },
    { url: 'ssh://git@[2606:4700::1]/app.git', key: 'ssh:[2606:4700::1]/app.git' },
    { url: 'ssh://git@[2606:4700::1]:2222/app', key: 'ssh:[2606:4700::1]:2222/app' },
    { url: 'git@[2606:4700::1]:app.git', key: 'ssh:~git@[2606:4700::1]/app.git' },
    { url: 'ssh://git@[2606:4700:0:0:0:0:0:7]/app', key: 'ssh:[2606:4700::7]/app' },
    { url: 'git@[2606:4700:0000::0007]:/app', key: 'ssh:[2606:4700::7]/app' },
    { url: 'https://[2606:4700::ABCD]/app', key: 'http:[2606:4700::abcd]/app' },
    { url: 'https://93.184.215.14/a/app', key: 'http:93.184.215.14/a/app' },
  ])('reads $url as $key', ({ url, key }) => {
    expect(identityOfOrigin(url)).toEqual({ kind: 'remote', remote: key })
  })
})

describe('the remotes a Repository identity refuses', () => {
  it.each([
    // Review round 3: each of these merged, or could merge, two repositories.
    'ssh://b.com/~c/../d',
    'ssh://b.com/x/../~c/d',
    'ssh://b.com/%2e%2e/x',
    'b.com:/~c/d',
    'git@b.com:/~c/d',
    'ssh://b.com//~c/d',
    'b.com:/~/x',
    'git@b.com:/~/x',
    'ssh://git@b.com/a?',
    'ssh://git@b.com/a#',
    'https://github.com/a?x=1',
    'ssh://git@b.com/%ff',
    'git@b.com:/%ff',
    'https://github.com/%25ff',
    'caf%e9',
    'https://github.com/a\\b',
    'https://github.com/o/\tr',
    'https://github.com/o/r\n',
    'git@github.com:o/r\n',
    'SSH://github.com/o/r',
    // Escapes, queries, fragments and credentials.
    'https://github.com/o/my%20app',
    'https://github.com/o%2Fr',
    'https://github.com/o/r#y',
    'https://user:token@github.com/o/r',
    'https://@github.com/o/r',
    // Paths outside the segment grammar.
    'https://github.com//o/r',
    'https://github.com/o//r',
    'https://github.com/o/r//',
    'https://github.com/./o/r',
    'https://github.com/o/..',
    'https://github.com/o/.git',
    'https://github.com/o/..git',
    'https://git.example.org/o/.git',
    'ssh://git@git.example.org/o/..git',
    'https://github.com/',
    'https://github.com',
    'https://git.example.com/~git/team/app',
    'ssh://git@github.com/~git/o/r',
    'git@github.com:~git/o/r',
    'git@github.com:-o/r',
    'git@github.com:o/r:x',
    'git@github.com:o/r@x',
    'git@git.example.org:.git',
    'git@git.example.org:~',
    // SCP-like addresses Git splits at their first colon, and logins outside the grammar.
    'x:y@github.com:o/r',
    'x:y@git.example.com:/p',
    'a@b@github.com:o/r',
    'team/app:github.com:o/r',
    'github.com:openwaggle/app.git',
    '@github.com:o/r',
    '-oProxyCommand=x@github.com:o/r',
    '[git@git.example.com:2222]:team/app',
    'git@[2606:4700::1:app',
    'git@[2606:4700::1]x:app',
    '[2606:4700::1]:/srv/app',
    // Hosts and ports outside the grammar.
    'https://bücher.example.com/o/r',
    'https://-github.com/o/r',
    'https://github.com:/o/r',
    'https://github.com:22a/o/r',
    'https://[github.com]/o/r',
    // Brackets hold an IPv6 address, which always has a colon.
    'https://[add.bee]/o/r',
    'https://[8.8.8.8]/o/r',
    'ssh://git@[8.8.8.8]:2222/o/r',
    'git@[8.8.8.8]:o/r',
    'git@[add.bee]:/srv/app',
    // Spaces, other schemes, helpers and local paths.
    ' git@github.com:o/r',
    'git@github.com:o/r ',
    'svn://git.example.org/app',
    'ftp://git.example.org/app',
    'file:///srv/git/app.git',
    'ext::ssh -i key git.example.org %S app',
    'codecommit::us-east-1://app',
    '/srv/git/app.git',
    '../app.git',
    'C:/repositories/app.git',
    'C:\\repositories\\app',
    '',
  ])('gives no remote identity to %j', (url) => {
    expect(identityOfOrigin(url)).toEqual(LOCAL)
  })

  // Exhaustive over a fixed set, not random: every ASCII character outside the grammar, and four
  // non-ASCII ones, put at every position of four accepted remotes, refuses each of them.
  it('refuses every accepted remote with a character outside the grammar in it', () => {
    const accepted = [
      'https://github.com/team/app.git',
      'ssh://git@git.example.org:2222/~ana/app',
      'git@github.com:team/app.git',
      'git@[2606:4700::1]:team/app',
    ]
    const outside = [
      ...Array.from({ length: 128 }, (_, code) => String.fromCharCode(code)).filter(
        (character) => !/[A-Za-z0-9._~/:@[\]+-]/u.test(character),
      ),
      'é',
      '\u00a0',
      '\u2028',
      '\u{1f600}',
    ]
    const accepting = accepted.flatMap((remote) =>
      outside.flatMap((character) =>
        Array.from({ length: remote.length + 1 }, (_, index) => {
          const changed = `${remote.slice(0, index)}${character}${remote.slice(index)}`
          return identityOfOrigin(changed).kind === 'local' ? [] : [changed]
        }).flat(),
      ),
    )
    expect(accepting).toEqual([])
  })

  // Hand-picked violations made of allowed characters, each put in every listed path, login or
  // host form. The rule says only "no key", not why, so the assertion is that each one is local.
  it('refuses every structural violation at a path, login or host position', () => {
    const atPath = [
      (part: string) => `https://github.com/team${part}/app.git`,
      (part: string) => `git@github.com:team${part}/app.git`,
      (part: string) => `git@git.example.org:/srv/team${part}/app`,
      (part: string) => `ssh://git@git.example.org:2222/~ana/team${part}/app`,
      (part: string) => `git://git.example.org/team${part}/app`,
    ]
    const pathParts = ['/', '/.', '/..', '/~', '/~ana', '/-x', '+', '+x', '@', '@@', ':', '/:']
    const atLogin = [
      (login: string) => `${login}@github.com:team/app.git`,
      (login: string) => `ssh://${login}@github.com/team/app.git`,
      (login: string) => `https://${login}@github.com/team/app.git`,
    ]
    const logins = ['', '-git', 'g:it', 'git:', 'git@', '@git', 'g@@it', 'g+it', '~git']
    const atHost = [
      (host: string) => `https://${host}/team/app.git`,
      (host: string) => `ssh://git@${host}/team/app.git`,
      (host: string) => `git@${host}:team/app.git`,
    ]
    const hosts = [
      '-github.com',
      'github.com:',
      'github.com:2a',
      'github.com:+22',
      'github..com',
      '@github.com',
      'git@@github.com',
      'github.com@',
      '~github.com',
      'github.com+',
    ]
    const violations = [
      ...atPath.flatMap((form) => pathParts.map(form)),
      ...atLogin.flatMap((form) => logins.map(form)),
      ...atHost.flatMap((form) => hosts.map(form)),
    ]
    expect(violations.filter((remote) => identityOfOrigin(remote).kind !== 'local')).toEqual([])
  })

  // A last segment that is `.git`, or would be `.` or `..` without it, names no repository.
  it.each(['.git', '..git', '...git'])('refuses a last segment %s in every transport', (last) => {
    const forms = [
      `https://github.com/o/${last}`,
      `https://git.example.org/o/${last}`,
      `http://git.example.org:8080/o/${last}`,
      `ssh://git@github.com/o/${last}`,
      `ssh://git@git.example.org/o/${last}`,
      `git+ssh://git@git.example.org:2222/o/${last}`,
      `git@github.com:o/${last}`,
      `git@github.com:${last}`,
      `git@git.example.org:o/${last}`,
      `git@git.example.org:/srv/${last}`,
      `git@git.example.org:${last}`,
      `git://github.com/o/${last}`,
      `git://git.example.org/o/${last}`,
      `ssh://git@git.example.org/~/${last}`,
      `ssh://git.example.org/~ana/${last}`,
      `ana@git.example.org:~git/${last}`,
    ]
    expect(forms.filter((remote) => identityOfOrigin(remote).kind !== 'local')).toEqual([])
  })

  it('refuses a + in a path', () => {
    expect(identityOfOrigin('https://github.com/team/a+b.git')).toEqual(LOCAL)
    expect(identityOfOrigin('git@github.com:team/c++.git')).toEqual(LOCAL)
  })
})
