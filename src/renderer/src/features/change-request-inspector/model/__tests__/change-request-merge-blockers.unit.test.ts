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

const noun = 'pull request'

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
    })
    expect(verdict).toEqual({
      kind: 'clear',
      blockers: [],
      waiting: [],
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
    })
    expect(verdict.kind === 'blocked' && verdict.blockers).toEqual([reason])
  })

  it('says a merged request is merged', () => {
    expect(mergeVerdict({ details: details({ state: 'merged' }), checks: [], noun })).toEqual({
      kind: 'finished',
      sentence: 'This pull request is merged.',
    })
  })
})
