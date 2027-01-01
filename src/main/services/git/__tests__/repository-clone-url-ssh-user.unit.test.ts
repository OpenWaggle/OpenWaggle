import { describe, expect, it } from 'vitest'
import { parseCloneUrl } from '../repository-clone-url'

/*
 * `%r` in a user's ProxyCommand expands to the SSH user name, so a user that is more than a plain
 * word reaches a shell on OpenSSH before 9.6 (CVE-2023-51385).
 */

describe('the SSH user of a clone URL', () => {
  it.each([
    ['$(id)@git.example.test:acme/widgets.git', 'command substitution (SCP)'],
    ['`id`@git.example.test:acme/widgets.git', 'backticks (SCP)'],
    ['a;b@git.example.test:acme/widgets.git', 'semicolon (SCP)'],
    ['a|b@git.example.test:acme/widgets.git', 'pipe (SCP)'],
    ['a&b@git.example.test:acme/widgets.git', 'ampersand (SCP)'],
    ["a'b@git.example.test:acme/widgets.git", 'quote (SCP)'],
    ['ssh://%0aProxyCommand@git.example.test/acme/widgets.git', 'encoded newline'],
    ['ssh://a%20-oFoo@git.example.test/acme/widgets.git', 'encoded space and option'],
    ['ssh://$(id)@git.example.test/acme/widgets.git', 'command substitution (URL)'],
    ['ssh://a%3Bb@git.example.test/acme/widgets.git', 'encoded semicolon'],
    ['ssh://a%60b@git.example.test/acme/widgets.git', 'encoded backtick'],
    ['ssh://%2doProxyCommand=x@git.example.test/acme/widgets.git', 'encoded leading dash'],
    ['ssh://-oProxyCommand=x@git.example.test/acme/widgets.git', 'leading dash'],
    ['ssh://a%00b@git.example.test/acme/widgets.git', 'encoded NUL'],
  ])('refuses %s (%s)', (rawUrl) => {
    expect(parseCloneUrl(rawUrl)).toMatchObject({ ok: false })
  })

  it.each([
    ['git@git.example.test:acme/widgets.git', 'git@git.example.test:acme/widgets.git'],
    [
      'mona.lisa_1-x~y@git.example.test:acme/widgets.git',
      'mona.lisa_1-x~y@git.example.test:acme/widgets.git',
    ],
    ['ssh://git@git.example.test/acme/widgets.git', 'ssh://git@git.example.test/acme/widgets.git'],
    [
      'ssh://%67it@git.example.test/acme/widgets.git',
      'ssh://%67it@git.example.test/acme/widgets.git',
    ],
    ['ssh://git.example.test/acme/widgets.git', 'ssh://git.example.test/acme/widgets.git'],
  ])('keeps the plain user of %s', (rawUrl, rebuilt) => {
    expect(parseCloneUrl(rawUrl)).toMatchObject({ ok: true, normalizedUrl: rebuilt })
  })
})
