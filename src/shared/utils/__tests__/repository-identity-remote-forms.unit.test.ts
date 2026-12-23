import { describe, expect, it } from 'vitest'
import { repositoryIdentityOf } from '../repository-identity'

const COMMON = '/work/app/.git'
const LOCAL = { kind: 'local', commonDirectory: COMMON }

function identityOfOrigin(url: string) {
  return repositoryIdentityOf([{ name: 'origin', url }], COMMON)
}

// Git splits an SCP-like address at its first colon (`parse_connect_url` in connect.c).
describe('an SCP-like remote, read as Git reads it', () => {
  it.each([
    // ssh runs to the host `x`, with the path `y@github.com:o/r`.
    { form: 'a colon in the login', url: 'x:y@github.com:o/r' },
    { form: 'a colon in the login, absolute path', url: 'x:y@git.example.com:/p' },
    { form: 'a slash before the first colon', url: 'team/app:github.com:o/r' },
    { form: 'a relative path with a colon', url: './github.com:o/r' },
    { form: 'an empty login', url: '@github.com:o/r' },
    { form: 'an empty login before a bracket', url: '@[2001:db8::1]:app' },
    { form: 'a host read as an ssh option', url: '-oProxyCommand=x@github.com:o/r' },
    { form: 'a path read as an ssh option', url: 'git@github.com:-o/r' },
    { form: 'a bracket not closed', url: 'git@[2001:db8::1:app' },
    { form: 'a bracket not before the colon', url: 'git@[2001:db8::1]x:app' },
    { form: 'a host and port in brackets', url: '[git@git.example.com:2222]:team/app' },
    { form: 'a bracket after the colon', url: 'git@github.com:o/r@[x]' },
    { form: 'a stray bracket', url: 'git@git]hub.com:o/r' },
    { form: 'a space before', url: ' git@github.com:o/r' },
    { form: 'a space after', url: 'git@github.com:o/r ' },
    { form: 'a space around a URL', url: '  https://github.com/o/r  ' },
  ])('gives no remote identity to $form', ({ url }) => {
    expect(identityOfOrigin(url)).toEqual(LOCAL)
  })

  it.each([
    { form: 'the last @ before the host', url: 'a@b@github.com:o/r', key: 'github.com/o/r' },
    { form: 'a port-like path', url: 'github.com:2222/o/r', key: 'github.com/2222/o/r' },
    { form: 'a bracketed host', url: '[2001:db8::1]:/srv/app', key: '[2001:db8::1]/srv/app' },
    {
      form: 'a login and a bracketed host',
      url: 'git@[2001:db8::1]:/srv/app',
      key: '[2001:db8::1]/srv/app',
    },
    { form: 'a colon in the path', url: 'git@github.com:o/r:x', key: 'github.com/o/r:x' },
  ])('reads $form', ({ url, key }) => {
    expect(identityOfOrigin(url)).toEqual({ kind: 'remote', remote: key })
  })
})

// A query is part of what the server is asked for, and Git decodes `%2F` to a slash on SSH only.
describe('a URL remote with a query or escapes', () => {
  it.each([
    { form: 'a query', url: 'https://github.com/o/r.git?x=1' },
    { form: 'a fragment', url: 'https://github.com/o/r.git#y' },
    { form: 'a query and a fragment', url: 'https://github.com/o/r.git?x=1#y' },
    { form: 'an SSH fragment', url: 'ssh://git@github.com/o/r#y' },
  ])('gives no remote identity to $form', ({ url }) => {
    expect(identityOfOrigin(url)).toEqual(LOCAL)
  })

  it.each([
    { escape: 'a slash', url: 'https://github.com/o%2Fr', key: 'github.com/o%2Fr' },
    { escape: 'a small slash', url: 'https://github.com/o%2fr', key: 'github.com/o%2Fr' },
    { escape: 'a backslash', url: 'https://github.com/o%5Cr', key: 'github.com/o%5Cr' },
    { escape: 'a question mark', url: 'https://github.com/o%3Fr', key: 'github.com/o%3Fr' },
    { escape: 'a hash', url: 'https://github.com/o%23r', key: 'github.com/o%23r' },
    { escape: 'a percent', url: 'https://github.com/o%25r', key: 'github.com/o%25r' },
    {
      escape: 'an escaped percent escape',
      url: 'https://github.com/o%252Fr',
      key: 'github.com/o%252Fr',
    },
    { escape: 'a letter', url: 'https://github.com/%6F/r', key: 'github.com/o/r' },
    { escape: 'a malformed escape', url: 'https://github.com/o%zz/r', key: 'github.com/o%25zz/r' },
  ])('keeps the escape of $escape', ({ url, key }) => {
    expect(identityOfOrigin(url)).toEqual({ kind: 'remote', remote: key })
  })

  it.each([
    { pair: 'a/b and a%2Fb', a: 'https://github.com/a/b', b: 'https://github.com/a%2Fb' },
    {
      pair: 'a/b and a%5Cb over SSH',
      a: 'ssh://git@github.com/a/b',
      b: 'ssh://git@github.com/a%5Cb',
    },
  ])('keeps $pair apart', ({ a, b }) => {
    expect(identityOfOrigin(a)).not.toEqual(identityOfOrigin(b))
  })

  // An SCP-like path is literal, so its `%`, `?`, `#` and `\` read as a URL's escapes.
  it.each([
    { scp: 'git@github.com:o/a%b', url: 'ssh://git@github.com/o/a%25b' },
    { scp: 'git@github.com:o/a?b', url: 'https://github.com/o/a%3Fb' },
    { scp: 'git@github.com:o/a#b', url: 'https://github.com/o/a%23b' },
    { scp: 'git@github.com:o/a%2Fb', url: 'https://github.com/o/a%252Fb' },
  ])('reads $scp as $url', ({ scp, url }) => {
    expect(identityOfOrigin(scp)).toEqual(identityOfOrigin(url))
    expect(identityOfOrigin(scp)).not.toEqual(LOCAL)
  })
})
