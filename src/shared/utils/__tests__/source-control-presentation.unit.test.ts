import { describe, expect, it } from 'vitest'
import {
  DEFAULT_CHANGE_REQUEST_TERMINOLOGY,
  changeRequestSite,
  formatCreateChangeRequest,
  formatViewChangeRequest,
  getChangeRequestTerminology,
} from '../source-control-presentation'

describe('source-control-presentation', () => {
  it('uses PR terminology for github', () => {
    const t = getChangeRequestTerminology('github')
    expect(t.shortLabel).toBe('PR')
    expect(t.singular).toBe('pull request')
    expect(t.providerName).toBe('GitHub')
  })

  it('uses MR terminology for gitlab', () => {
    const t = getChangeRequestTerminology('gitlab')
    expect(t.shortLabel).toBe('MR')
    expect(t.singular).toBe('merge request')
    expect(t.providerName).toBe('GitLab')
  })

  it('falls back to default terminology for unknown/null provider', () => {
    expect(getChangeRequestTerminology(null)).toEqual(DEFAULT_CHANGE_REQUEST_TERMINOLOGY)
  })

  it('formats provider-aware action labels', () => {
    expect(formatCreateChangeRequest('github')).toBe('Create PR')
    expect(formatCreateChangeRequest('gitlab')).toBe('Create MR')
    expect(formatViewChangeRequest('gitlab')).toBe('View MR')
  })
})

describe('changeRequestSite', () => {
  it.each([
    ['gitlab', 'https://git.acme.io/a/b/-/merge_requests/2', 'host', 'GitLab'],
    ['gitlab', 'https://git.acme.io/a/b/-/merge_requests/2', 'address', 'git.acme.io'],
    ['gitlab', 'https://gitlab.com/a/b/-/merge_requests/2', 'address', 'GitLab'],
    ['tanstack-source', 'https://forge.acme.io/@a/b/pull/2', 'address', 'forge.acme.io'],
    ['tanstack-source', 'https://source.tanstack.com/@a/b/pull/2', 'address', 'TanStack Source'],
    ['github', 'https://ghe.acme.io/a/b/pull/2', 'address', 'GitHub'],
    [null, 'https://gitlab.acme.io/a/b', 'host', 'gitlab.acme.io'],
    [null, 'https://github.com/a/b', 'address', 'GitHub'],
    [null, 'not a url', 'host', null],
    // `PUBLIC_HOSTS[host]` read a member of Object.prototype for these hosts, and the name threw.
    [null, 'https://constructor/a/b/pull/1', 'address', 'constructor'],
    ['gitlab', 'https://__proto__/a/b/-/merge_requests/1', 'address', '__proto__'],
  ] as const)('names %s at %s, from the %s, as %s', (provider, url, origin, name) => {
    expect(changeRequestSite(provider, url, origin)).toBe(name)
  })
})
