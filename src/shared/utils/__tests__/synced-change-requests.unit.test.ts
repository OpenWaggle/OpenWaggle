import type { SourceControlRepositoryIdentity } from '@shared/types/change-request'
import { describe, expect, it } from 'vitest'
import { areSyncedCopies, syncedPairs, syncedRequestKey } from '../synced-change-requests'

/* The one rule by which the Sidebar's figure and the Pull requests list count a synced request once. */

function copy(
  provider: SourceControlRepositoryIdentity['provider'],
  overrides: { owner?: string; repository?: string; number?: number; head?: string | null } = {},
) {
  const host = {
    github: 'github.com',
    'tanstack-source': 'source.tanstack.com',
    gitlab: 'gitlab.com',
  }
  return {
    repository: {
      provider,
      host: host[provider],
      owner: overrides.owner ?? 'acme',
      repository: overrides.repository ?? 'widgets',
    },
    number: overrides.number ?? 7,
    headCommit: overrides.head === undefined ? 'b157c0f' : overrides.head,
  }
}

describe('a request synced between GitHub and TanStack Source', () => {
  // Each case failed against synced-change-requests.ts `areSyncedCopies` with that part of its
  // condition taken out.
  it.each([
    ['the same path, number and head', copy('tanstack-source'), true],
    [
      'the path in another case',
      copy('tanstack-source', { owner: 'Acme', repository: 'Widgets' }),
      true,
    ],
    ['another owner', copy('tanstack-source', { owner: 'acme-labs' }), false],
    ['another repository', copy('tanstack-source', { repository: 'gadgets' }), false],
    ['another number', copy('tanstack-source', { number: 8 }), false],
    ['the head in upper case', copy('tanstack-source', { head: 'B157C0F' }), true],
    ['another head', copy('tanstack-source', { head: '05ac9e2' }), false],
    ['no head on the Source copy', copy('tanstack-source', { head: null }), false],
    ['a GitLab request of the same path', copy('gitlab'), false],
    ['a second GitHub request', copy('github'), false],
  ])('is one request with %s: %s', (_case, other, synced) => {
    expect(areSyncedCopies(copy('github'), other)).toBe(synced)
  })

  it('never pairs two copies that both lack a head', () => {
    expect(
      areSyncedCopies(copy('github', { head: null }), copy('tanstack-source', { head: null })),
    ).toBe(false)
  })

  it('gives GitLab no key, so a GitLab row is never a candidate', () => {
    expect(syncedRequestKey(copy('gitlab'))).toBeNull()
    expect(syncedRequestKey(copy('tanstack-source', { owner: 'Acme' }))).toBe('acme/widgets#7')
  })

  it('puts each row in one pair at most, and leaves a split pair as two rows', () => {
    const github = copy('github')
    const source = copy('tanstack-source')
    const moved = copy('github', { number: 9, head: 'd83b6f1' })
    const behind = copy('tanstack-source', { number: 9, head: '05ac9e2' })
    const second = copy('tanstack-source')

    expect(syncedPairs([github, moved, behind, source, second])).toEqual([{ github, source }])
  })

  // Pins `syncedPairs` keying by path, number and head with no host: two hosts of one provider
  // compete for one copy, and the row listed first wins.
  it('gives a Source copy to the first of two GitHub hosts, and a GitHub copy the first Source', () => {
    const enterprise = {
      ...copy('github'),
      repository: { ...copy('github').repository, host: 'git.acme.test' },
    }
    const github = copy('github')
    const source = copy('tanstack-source')
    const mirror = {
      ...source,
      repository: { ...source.repository, host: 'source.acme.test' },
    }

    expect(syncedPairs([enterprise, github, source])).toEqual([{ github: enterprise, source }])
    expect(syncedPairs([github, mirror, source])).toEqual([{ github, source: mirror }])
  })
})
