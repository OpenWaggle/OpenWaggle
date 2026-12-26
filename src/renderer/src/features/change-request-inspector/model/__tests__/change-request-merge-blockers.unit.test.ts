import type { VcsChangeRequestDetails } from '@shared/types/git'
import { describe, expect, it } from 'vitest'
import { mergeVerdict } from '../change-request-merge-blockers'

function details(overrides: Partial<VcsChangeRequestDetails> = {}) {
  const value: VcsChangeRequestDetails = {
    title: 'Fix',
    url: 'https://github.com/o/r/pull/7',
    baseRef: 'main',
    headRef: 'fix',
    state: 'open',
    reference: '7',
    headCommit: 'abc',
    author: null,
    changedFiles: null,
    additions: null,
    deletions: null,
    files: [],
    checks: [],
    reviewDecision: 'approved',
    mergeability: 'mergeable',
    commentsCount: null,
    reviewsCount: null,
    reviewThreadsCount: null,
    unresolvedReviewThreadsCount: null,
    merge: { allowed: true, reason: null, methods: ['merge'] },
    ...overrides,
  }
  return value
}

const REQUIRED_RUNNING = [{ name: 'Unit', status: 'pending' as const, required: true }]
const noun = 'pull request'
const site = 'GitHub'

describe('mergeVerdict', () => {
  it('lets a request with only a failed optional check merge, as GitHub does when UNSTABLE', () => {
    const verdict = mergeVerdict({
      details: details(),
      checks: [
        { name: 'Lint', status: 'failed', required: false },
        { name: 'Docs', status: 'cancelled', required: false },
        { name: 'Bench', status: 'cancelled', required: false },
      ],
      noun,
      site,
    })
    expect(verdict).toEqual({
      kind: 'clear',
      blockers: [],
      kinds: new Map(),
      notes: [
        'The check “Lint” failed, but it is not required.',
        'The checks “Docs” and “Bench” were cancelled, but they are not required.',
      ],
    })
  })

  it('names every blocker in order', () => {
    const verdict = mergeVerdict({
      details: details({
        state: 'draft',
        mergeability: 'conflicting',
        reviewDecision: 'changes-requested',
        merge: { allowed: false, reason: 'Draft.', methods: ['merge'] },
      }),
      checks: [
        { name: 'Unit', status: 'failed', required: true },
        { name: 'Types', status: 'failed', required: true },
        { name: 'E2E', status: 'cancelled', required: true },
      ],
      noun,
      site,
    })
    expect(verdict.kind === 'blocked' && verdict.blockers).toEqual([
      'This pull request is a draft. Mark it ready for review to merge it.',
      'It has conflicts with main. Resolve them before merging.',
      'The required checks “Unit” and “Types” failed.',
      'The required check “E2E” was cancelled.',
      'A reviewer requested changes.',
    ])
  })

  it('falls back on the host’s sentence when nothing it read names the blocker', () => {
    const reason = 'The base branch requires this branch to be up to date.'
    const verdict = mergeVerdict({
      details: details({ mergeability: 'blocked', merge: { allowed: false, reason, methods: [] } }),
      checks: [],
      noun,
      site,
    })
    expect(verdict.kind === 'blocked' && verdict.blockers).toEqual([reason])
  })

  it('says a merged request is merged', () => {
    expect(mergeVerdict({ details: details({ state: 'merged' }), checks: [], noun, site })).toEqual(
      {
        kind: 'finished',
        sentence: 'This pull request is merged.',
      },
    )
  })

  it('names a blocker whenever the host will not merge, even with nothing it read', () => {
    const verdictFor = (overrides: Partial<VcsChangeRequestDetails>) => {
      const verdict = mergeVerdict({ details: details(overrides), checks: [], noun, site })
      return verdict.kind === 'blocked' ? verdict.blockers : verdict.kind
    }
    expect(verdictFor({ merge: { allowed: false, reason: null, methods: ['merge'] } })).toEqual([
      'GitHub does not allow a merge yet and has not said why.',
    ])
    expect(verdictFor({ merge: { allowed: true, reason: null, methods: [] } })).toEqual([
      'GitHub offers no merge method for this pull request.',
    ])
    expect(verdictFor({ headCommit: null })).toEqual([
      'OpenWaggle does not know this pull request’s head commit yet, so it cannot merge it.',
    ])
    expect(verdictFor({})).toBe('clear')
  })

  it('says a failed check may block only when nothing says what is required or else blocks', () => {
    const checks = [
      { name: 'Unit', status: 'failed' as const },
      { name: 'E2E', status: 'cancelled' as const },
    ]
    const refused = { allowed: false, reason: 'Merging is blocked.', methods: ['merge' as const] }
    const alone = mergeVerdict({ details: details({ merge: refused }), checks, noun, site })
    expect(alone.kind === 'blocked' && alone.blockers).toEqual([
      'Merging is blocked.',
      'The check “Unit” failed and may block a merge.',
      'The check “E2E” was cancelled and may block a merge.',
    ])
    const conflicting = mergeVerdict({
      details: details({ mergeability: 'conflicting', merge: refused }),
      checks,
      noun,
      site,
    })
    expect(conflicting.kind === 'blocked' && conflicting.blockers).toEqual([
      'It has conflicts with main. Resolve them before merging.',
    ])
  })

  it('notes a failed check of unknown requirement beside checks the host did say about', () => {
    const verdict = mergeVerdict({
      details: details(),
      checks: [
        { name: 'Unit', status: 'passed', required: true },
        { name: 'Lint', status: 'failed' },
        { name: 'Docs', status: 'failed', required: false },
      ],
      noun,
      site,
    })
    expect(verdict).toEqual({
      kind: 'clear',
      blockers: [],
      kinds: new Map(),
      notes: [
        'The check “Docs” failed, but it is not required.',
        'The check “Lint” failed, and GitHub has not said whether it is required.',
      ],
    })
  })

  // Checked against `kindOf` and `hostWorking` in change-request-merge-blockers.ts.
  it('tells what needs fixing from what waits and from a draft', () => {
    const kindsOf = (overrides: Partial<VcsChangeRequestDetails>, checks = REQUIRED_RUNNING) => {
      const verdict = mergeVerdict({ details: details(overrides), checks, noun, site })
      return verdict.kind === 'blocked' ? [...verdict.kinds] : verdict.kind
    }
    const working = 'GitHub is still working out whether this pull request can merge.'
    expect(
      kindsOf({
        state: 'draft',
        mergeability: 'conflicting',
        reviewDecision: 'review-required',
        merge: { allowed: false, reason: 'Draft.', methods: ['merge'] },
      }),
    ).toEqual([
      ['This pull request is a draft. Mark it ready for review to merge it.', 'draft'],
      ['It has conflicts with main. Resolve them before merging.', 'blocks'],
      ['The required check “Unit” is still running.', 'waits'],
      ['It needs an approving review.', 'blocks'],
    ])
    expect(
      kindsOf(
        { mergeability: 'unknown', merge: { allowed: false, reason: working, methods: [] } },
        [],
      ),
    ).toEqual([[working, 'waits']])
    // The same sentence while the host knows the request can merge is a refusal.
    expect(
      kindsOf(
        { mergeability: 'blocked', merge: { allowed: false, reason: working, methods: [] } },
        [],
      ),
    ).toEqual([[working, 'blocks']])
  })

  // Checked against `hostWorking` in change-request-merge-blockers.ts: with the mergeability
  // unknown, every sentence of OpenWaggle's own also got the Waiting mark.
  it('marks only the host’s own sentence as waiting while its mergeability is unknown', () => {
    const kindsOf = (
      merge: VcsChangeRequestDetails['merge'],
      headCommit: string | null = 'abc',
    ) => {
      const verdict = mergeVerdict({
        details: details({ mergeability: 'unknown', merge, headCommit }),
        checks: [],
        noun,
        site,
      })
      return verdict.kind === 'blocked' ? [...verdict.kinds.values()] : verdict.kind
    }

    expect(kindsOf({ allowed: true, reason: null, methods: [] })).toEqual(['blocks'])
    expect(kindsOf({ allowed: true, reason: null, methods: ['merge'] }, null)).toEqual(['blocks'])
    expect(kindsOf({ allowed: false, reason: null, methods: ['merge'] })).toEqual(['blocks'])
    expect(kindsOf({ allowed: false, reason: 'Still working.', methods: [] })).toEqual(['waits'])
  })
})
