import { SessionId } from '@shared/types/brand'
import type { SessionSummary } from '@shared/types/session'
import { describe, expect, it } from 'vitest'
import {
  keepShownSearchOrder,
  normalizeSidebarSearchQuery,
  rankSidebarSearchResults,
  sidebarSearchMatchTier,
} from '../sidebar-search-ranking'

function session(id: string, title: string, updatedAt: number) {
  return {
    id: SessionId(id),
    title,
    projectPath: '/repo/alpha',
    createdAt: 1,
    updatedAt,
  } satisfies SessionSummary
}

const ids = (sessions: readonly SessionSummary[]) => sessions.map((entry) => String(entry.id))

describe('sidebarSearchMatchTier', () => {
  it('puts a title that starts with the query first, whatever its case', () => {
    expect(sidebarSearchMatchTier('Audit the login flow', 'audit')).toBe(0)
  })

  it('puts a word that starts with the query second', () => {
    expect(sidebarSearchMatchTier('Run the audit again', 'audit')).toBe(1)
    expect(sidebarSearchMatchTier('fix-audit-log', 'audit')).toBe(1)
    expect(sidebarSearchMatchTier('Look at login flow', 'login fl')).toBe(1)
  })

  it('finds a later word start after a match inside a word', () => {
    expect(sidebarSearchMatchTier('reaudit then audit', 'audit')).toBe(1)
  })

  it('puts a title that only contains the query third', () => {
    expect(sidebarSearchMatchTier('Reaudit the cache', 'audit')).toBe(2)
  })

  it('puts a title without the query last, as a match on the project name', () => {
    expect(sidebarSearchMatchTier('Fix the cache', 'alpha')).toBe(3)
  })

  it('treats every title alike when nothing is typed', () => {
    expect(sidebarSearchMatchTier('Anything', '')).toBe(0)
  })
})

describe('rankSidebarSearchResults', () => {
  it('orders by tier, then the most recent first within a tier', () => {
    const ranked = rankSidebarSearchResults(
      [
        session('project-only', 'Fix the cache', 90),
        session('contains-old', 'Reaudit one', 10),
        session('word', 'Run the audit', 20),
        session('contains-new', 'Reaudit two', 30),
        session('starts-old', 'Audit old', 5),
        session('starts-new', 'Audit new', 50),
      ],
      'audit',
    )

    expect(ids(ranked)).toEqual([
      'starts-new',
      'starts-old',
      'word',
      'contains-new',
      'contains-old',
      'project-only',
    ])
  })

  it('orders by recency alone with no query', () => {
    const ranked = rankSidebarSearchResults(
      [session('old', 'B', 1), session('new', 'A', 3), session('middle', 'C', 2)],
      '',
    )
    expect(ids(ranked)).toEqual(['new', 'middle', 'old'])
  })

  // issue 702 story 16: a Session found by its request's number had only the project-only tier.
  it('puts a Session whose linked request the query names by number above every title match', () => {
    const named = session('named', 'Other work', 1)
    const ranked = rankSidebarSearchResults(
      [session('title', '12345 notes', 50), named],
      '12345',
      (candidate) =>
        candidate === named
          ? [
              {
                key: 'k',
                url: 'https://example.test/acme/widgets/pull/12345',
                provider: 'github',
                number: 12345,
                title: null,
                state: 'open',
                failedChecks: null,
                reviewDecision: null,
                watch: null,
              },
            ]
          : [],
    )
    expect(ids(ranked)).toEqual(['named', 'title'])
  })

  it('does not change the array it is given', () => {
    const sessions = [session('old', 'Audit', 1), session('new', 'Audit', 2)]
    rankSidebarSearchResults(sessions, 'audit')
    expect(ids(sessions)).toEqual(['old', 'new'])
  })
})

describe('normalizeSidebarSearchQuery', () => {
  it('trims and lower-cases', () => {
    expect(normalizeSidebarSearchQuery('  Audit Log ')).toBe('audit log')
  })
})

describe('keepShownSearchOrder', () => {
  it('keeps the shown rows in place and adds a later page after them, ranked among itself', () => {
    const shown = ['word', 'contains']
    // A late page brought two Sessions; one ranks above everything already shown.
    const ranked = [
      session('late-best', 'Audit first', 99),
      session('word', 'Run the audit', 20),
      session('late-other', 'Reaudit late', 40),
      session('contains', 'Reaudit', 10),
    ]

    expect(ids(keepShownSearchOrder(shown, ranked))).toEqual([
      'word',
      'contains',
      'late-best',
      'late-other',
    ])
  })

  it('drops a shown row that left the matches and moves nothing else', () => {
    const ranked = [session('b', 'Audit b', 2), session('c', 'Audit c', 1)]
    expect(ids(keepShownSearchOrder(['a', 'c', 'b'], ranked))).toEqual(['c', 'b'])
  })

  it('is the ranking itself while nothing is shown', () => {
    const ranked = [session('a', 'Audit', 2), session('b', 'Audit', 1)]
    expect(ids(keepShownSearchOrder([], ranked))).toEqual(['a', 'b'])
  })
})
