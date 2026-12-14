import { hostname } from 'node:os'
import { describe, expect, it } from 'vitest'
import { isNetworkRemoteUrl } from '../owning-project-path'

/*
 * Short review 2 of #610. Removal counts a submodule's remote as one only when every URL it
 * fetches from reaches another machine (ADR 0060); anything else keeps what came from it.
 */
describe('a remote URL that reaches another machine', () => {
  it.each([
    'https://github.com/org/repo.git',
    'http://git.example.com/repo',
    'ssh://git@github.com:22/org/repo',
    'git://example.test/repo',
    'git+ssh://example.test/repo',
    'git@github.com:org/repo.git',
    'example.test:repo',
    'https://10.0.0.5/repo',
  ])('counts %s', (url) => {
    expect(isNetworkRemoteUrl(url)).toBe(true)
  })

  it.each([
    '.',
    '../repo',
    '/srv/repo',
    'C:/repo',
    'file:///srv/repo',
    'file://localhost/srv/repo',
    'ext::ssh -i key example.test %S repo',
    'persistent-https://example.test/repo',
    'ftp://example.test/repo',
    'ssh://localhost/repo',
    'localhost:repo',
    'ssh://foo.localhost/repo',
    'https://LOCALHOST./repo',
    'ssh://127.0.0.1/repo',
    'ssh://127.1/repo',
    'ssh://2130706433/repo',
    'ssh://0.0.0.0/repo',
    'ssh://[::1]/repo',
    '[::1]:repo',
    'http://[::ffff:127.0.0.1]/repo',
    `ssh://${hostname()}/repo`,
    `${hostname().split('.')[0]}:repo`,
    'not a url at all',
  ])('does not count %s', (url) => {
    expect(isNetworkRemoteUrl(url)).toBe(false)
  })
})
