import { describe, expect, it } from 'vitest'
import {
  answeredByGitHub,
  linkedChangeRequestIdentityFromUrl,
  linkedChangeRequestIdentityOf,
  foldsNameCase,
  linkedChangeRequestKey,
  parseChangeRequestUrl,
} from '../change-request-url'

describe('parseChangeRequestUrl', () => {
  it.each([
    {
      shape: 'a GitHub pull request',
      url: 'https://github.com/OpenWaggle/OpenWaggle/pull/702',
      identity: {
        provider: 'github',
        host: 'github.com',
        owner: 'OpenWaggle',
        repository: 'OpenWaggle',
        number: 702,
        url: 'https://github.com/OpenWaggle/OpenWaggle/pull/702',
      },
    },
    {
      shape: 'a GitHub Enterprise Cloud pull request',
      url: 'https://acme.ghe.com/team/app/pull/3',
      identity: {
        provider: 'github',
        host: 'acme.ghe.com',
        owner: 'team',
        repository: 'app',
        number: 3,
        url: 'https://acme.ghe.com/team/app/pull/3',
      },
    },
    {
      shape: 'a GitHub-shaped pull request on a host nobody said is GitHub, on a tab, with a port',
      url: 'https://GHE.example.com:8443/team/app/pull/9/files#diff-1',
      identity: {
        provider: null,
        host: 'ghe.example.com:8443',
        owner: 'team',
        repository: 'app',
        number: 9,
        url: 'https://ghe.example.com:8443/team/app/pull/9',
      },
    },
    {
      shape: 'a GitLab merge request in a nested group',
      url: 'https://gitlab.com/group/sub/project/-/merge_requests/42/diffs',
      identity: {
        provider: 'gitlab',
        host: 'gitlab.com',
        owner: 'group/sub',
        repository: 'project',
        number: 42,
        url: 'https://gitlab.com/group/sub/project/-/merge_requests/42',
      },
    },
    {
      shape: 'a TanStack Source pull request',
      url: 'https://source.tanstack.com/@OpenWaggle/OpenWaggle/pull/702',
      identity: {
        provider: 'tanstack-source',
        host: 'source.tanstack.com',
        owner: 'OpenWaggle',
        repository: 'OpenWaggle',
        number: 702,
        url: 'https://source.tanstack.com/@OpenWaggle/OpenWaggle/pull/702',
      },
    },
  ])('reads $shape', ({ url, identity }) => {
    expect(parseChangeRequestUrl(url)).toEqual(identity)
  })

  it.each([
    ['a repository page', 'https://github.com/OpenWaggle/OpenWaggle'],
    ['an issue', 'https://github.com/OpenWaggle/OpenWaggle/issues/702'],
    ['a pull request list', 'https://github.com/OpenWaggle/OpenWaggle/pulls'],
    ['a URL with credentials', 'https://token@github.com/OpenWaggle/OpenWaggle/pull/702'],
    ['a file URL', 'file:///repo/pull/1'],
    ['text that is not a URL', 'pull 702'],
    ['request number zero', 'https://github.com/o/r/pull/0'],
  ])('reads no request from %s', (_case, url) => {
    expect(parseChangeRequestUrl(url)).toBeNull()
  })
})

describe('linkedChangeRequestIdentityFromUrl', () => {
  it('keeps a request on a host whose shape OpenWaggle does not know as a plain link', () => {
    expect(
      linkedChangeRequestIdentityFromUrl(
        'https://bitbucket.org/team/app/pull-requests/5/#comments',
      ),
    ).toEqual({
      provider: null,
      host: 'bitbucket.org',
      owner: null,
      repository: null,
      number: null,
      url: 'https://bitbucket.org/team/app/pull-requests/5',
    })
  })

  it('refuses text that is not a web address', () => {
    expect(linkedChangeRequestIdentityFromUrl('not a url')).toBeNull()
  })
})

describe('linkedChangeRequestIdentityOf', () => {
  it('reads a supplied identity from its URL, so it cannot store another URL or key', () => {
    const supplied = {
      provider: 'github' as const,
      host: 'github.com',
      owner: 'o',
      repository: 'r',
      number: 99,
    }

    expect(linkedChangeRequestIdentityOf({ ...supplied, url: 'javascript:alert(1)' })).toBeNull()
    expect(linkedChangeRequestIdentityOf({ ...supplied, url: 'file:///o/r/pull/99' })).toBeNull()
    expect(
      linkedChangeRequestIdentityOf({ ...supplied, url: 'https://github.com/o/r/pull/12' }),
    ).toMatchObject({ number: 12 })
  })

  it('keeps no query string of a plain link, so a pasted token is never stored', () => {
    expect(
      linkedChangeRequestIdentityOf({
        url: 'https://bitbucket.org/team/app/pull-requests/5?access_token=secret#top',
      })?.url,
    ).toBe('https://bitbucket.org/team/app/pull-requests/5')
  })
})

describe('linkedChangeRequestKey', () => {
  it('keeps the case of a GitLab path, and one key whether or not a host was GitHub', () => {
    const key = (url: string, trusted: boolean) => {
      const identity = parseChangeRequestUrl(url, trusted ? answeredByGitHub : undefined)
      return identity ? linkedChangeRequestKey(identity) : null
    }

    expect(key('https://gitlab.com/Group/App/-/merge_requests/7', false)).toBe(
      'gitlab:gitlab.com/Group/App#7',
    )
    expect(key('https://ghe.acme.io/O/R/pull/4', false)).toBe('github:ghe.acme.io/o/r#4')
    expect(key('https://ghe.acme.io/O/R/pull/4', true)).toBe('github:ghe.acme.io/o/r#4')
  })

  it('gives one request one key whatever URL form it came in', () => {
    const forms = [
      'https://github.com/OpenWaggle/OpenWaggle/pull/702',
      'https://GitHub.com/openwaggle/openwaggle/pull/702/checks',
    ].map((url) => {
      const identity = parseChangeRequestUrl(url)
      return identity ? linkedChangeRequestKey(identity) : null
    })

    expect(forms).toEqual([
      'github:github.com/openwaggle/openwaggle#702',
      'github:github.com/openwaggle/openwaggle#702',
    ])
  })

  // change-request-url.ts lower-cased GitHub keys only, so two spellings were two Source links.
  it('folds the case of a TanStack Source key, as Source ignores the case of names', () => {
    const forms = [
      'https://source.tanstack.com/@OpenWaggle/OpenWaggle/pull/702',
      'https://source.tanstack.com/@openwaggle/openwaggle/pull/702/files',
    ].map((url) => {
      const identity = parseChangeRequestUrl(url)
      return identity ? linkedChangeRequestKey(identity) : null
    })

    expect(forms).toEqual([
      'tanstack-source:source.tanstack.com/openwaggle/openwaggle#702',
      'tanstack-source:source.tanstack.com/openwaggle/openwaggle#702',
    ])
    expect(foldsNameCase('tanstack-source')).toBe(true)
    expect(foldsNameCase('gitlab')).toBe(false)
  })
})
