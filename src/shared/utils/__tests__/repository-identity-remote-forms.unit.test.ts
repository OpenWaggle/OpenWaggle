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
