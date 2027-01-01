import { describe, expect, it } from 'vitest'
import { isSameCloneUrlRemote, parseCloneUrl } from '../repository-clone-url'

function parsed(rawUrl: string) {
  const result = parseCloneUrl(rawUrl)
  if (!result.ok) throw new Error(`expected ${rawUrl} to parse: ${result.reason}`)
  return result
}

describe('parseCloneUrl hands Git a rebuilt URL', () => {
  it.each([
    ['https://evil.com\\@github.com/acme/widgets.git'],
    ['https://github.com\\acme\\widgets.git'],
    ['ssh://git@evil.com\\@github.com/acme/widgets.git'],
    ['git@github.com:acme\\widgets.git'],
  ])('refuses a backslash anywhere in %s', (rawUrl) => {
    expect(parseCloneUrl(rawUrl)).toMatchObject({
      ok: false,
      reason: 'Clone URL cannot contain backslashes.',
    })
  })

  it.each([
    ['https://github.com/acme/%2e%2e/widgets.git'],
    ['https://github.com/acme/%2E%2E/widgets.git'],
    ['https://github.com/acme/%2e/widgets.git'],
    ['https://github.com/acme/%5cwidgets.git'],
    ['ssh://git@github.com/acme/%2e%2e/widgets.git'],
  ])('refuses the encoded dot segment or backslash in %s', (rawUrl) => {
    expect(parseCloneUrl(rawUrl).ok).toBe(false)
  })

  it('lowercases the scheme and the host of what it hands to Git', () => {
    expect(parsed('HTTPS://GitHub.COM/Acme/Widgets.git/').normalizedUrl).toBe(
      'https://github.com/Acme/Widgets.git',
    )
    expect(parsed('SSH://git@GitHub.COM:2222/acme/widgets').normalizedUrl).toBe(
      'ssh://git@github.com:2222/acme/widgets',
    )
    expect(parsed('git@GitHub.COM:acme/widgets.git').normalizedUrl).toBe(
      'git@github.com:acme/widgets.git',
    )
  })

  it('rebuilds the path from the parsed segments, not the pasted text', () => {
    expect(parsed('https://github.com//acme///widgets.git').normalizedUrl).toBe(
      'https://github.com/acme/widgets.git',
    )
    expect(parsed('https://source.tanstack.com/@mona/widgets.git').normalizedUrl).toBe(
      'https://source.tanstack.com/@mona/widgets.git',
    )
    expect(parsed('https://github.com/acme/wid%67ets.git').normalizedUrl).toBe(
      'https://github.com/acme/widgets.git',
    )
  })

  it('refuses an SSH user name that starts with "-", even percent-encoded', () => {
    for (const rawUrl of [
      'ssh://-oProxyCommand=evil@github.com/acme/widgets.git',
      'ssh://%2doProxyCommand=evil@github.com/acme/widgets.git',
      'ssh://%zz@github.com/acme/widgets.git',
    ]) {
      expect(parseCloneUrl(rawUrl).ok).toBe(false)
    }
    expect(parseCloneUrl('-oProxyCommand=evil@github.com:acme/widgets.git').ok).toBe(false)
  })
})

describe('parseCloneUrl keeps an absolute SCP path and refuses remote helpers', () => {
  it('keeps the leading slash of an SCP path: it names another path than a relative one', () => {
    expect(parsed('git@git.example.test:/srv/git/widgets.git').normalizedUrl).toBe(
      'git@git.example.test:/srv/git/widgets.git',
    )
    expect(parsed('git@git.example.test:srv/git/widgets.git').normalizedUrl).toBe(
      'git@git.example.test:srv/git/widgets.git',
    )
  })

  it.each([
    ['1x::cmd'],
    ['1x:::a/b'],
    ['ext::sh -c id'],
    ['git@git.example.test::acme/widgets.git'],
    ['git@git.example.test:acme::widgets.git'],
    ['https://git.example.test/acme::widgets.git'],
  ])('refuses %s: Git reads "::" as a remote helper', (rawUrl) => {
    expect(parseCloneUrl(rawUrl).ok).toBe(false)
  })

  it('refuses an SCP path that starts with ":"', () => {
    expect(parseCloneUrl('git@git.example.test::/acme/widgets.git')).toMatchObject({ ok: false })
  })
})

describe('isSameCloneUrlRemote reads remotes like the project catalogue', () => {
  const target = parsed('https://github.com/acme/widgets.git')

  it.each([
    'https://mona@github.com/acme/widgets.git',
    'http://github.com/acme/widgets',
    'git://github.com/acme/widgets.git',
    'ssh://git@GitHub.com:22/Acme/Widgets.git',
    'git@github.com:acme/widgets.git',
  ])('matches %s', (remote) => {
    expect(isSameCloneUrlRemote(remote, target)).toBe(true)
  })

  it.each([
    'https://mona@github.com/acme/other.git',
    'https://mona@gitlab.example.test/acme/widgets.git',
    '/work/widgets',
  ])('does not match %s', (remote) => {
    expect(isSameCloneUrlRemote(remote, target)).toBe(false)
  })
})
