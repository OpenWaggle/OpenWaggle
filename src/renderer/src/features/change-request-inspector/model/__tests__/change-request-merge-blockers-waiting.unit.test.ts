import type { VcsChangeRequestDetails } from '@shared/types/git'
import { describe, expect, it } from 'vitest'
import { mergeVerdict } from '../change-request-merge-blockers'

/*
 * Checks that wait on a person (#702): a required job held for an environment's reviewer blocks
 * until someone approves it, and a workflow run that waits for approval is a note, since the
 * checks it starts are not there yet.
 */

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

const PASSED = { name: 'Unit', status: 'passed' as const, required: true }
const REVIEW = { kind: 'environment-review' as const, environment: 'production' }
const APPROVAL = { kind: 'workflow-approval' as const, author: 'mona' }

function verdictOf(checks: Parameters<typeof mergeVerdict>[0]['checks']) {
  return mergeVerdict({ details: details(), checks, noun: 'pull request', site: 'GitHub' })
}

describe('mergeVerdict with checks that wait on a person', () => {
  // checkBlockers counted every pending required check as running, a blocker that clears on its
  // own: "The required check “deploy” is still running."
  it('says a required job waits for an environment reviewer, and that it blocks', () => {
    const verdict = verdictOf([
      PASSED,
      { name: 'deploy', status: 'pending', required: true, waitingOn: REVIEW },
    ])

    const sentence = 'The required check “deploy” waits for a reviewer to approve its environment.'
    expect(verdict).toMatchObject({ kind: 'blocked', blockers: [sentence] })
    expect(verdict.kind === 'finished' ? null : verdict.kinds.get(sentence)).toBe('blocks')
  })

  it('keeps a running required check apart from one that waits for a reviewer', () => {
    const verdict = verdictOf([
      { name: 'Lint', status: 'pending', required: true },
      { name: 'deploy', status: 'pending', required: true, waitingOn: REVIEW },
      { name: 'stage', status: 'pending', required: true, waitingOn: REVIEW },
    ])

    expect(verdict).toMatchObject({
      blockers: [
        'The required check “Lint” is still running.',
        'The required checks “deploy” and “stage” wait for a reviewer to approve their environments.',
      ],
    })
  })

  // mergeVerdict said nothing of runs that wait: "Nothing blocks a merge." while the jobs those
  // runs start, which may be required, did not exist yet.
  it('notes the workflow runs that wait for approval beside a clear verdict', () => {
    const verdict = verdictOf([
      PASSED,
      { name: 'CI', status: 'pending', waitingOn: APPROVAL },
      { name: 'Performance Gate', status: 'pending', waitingOn: APPROVAL },
    ])

    expect(verdict).toMatchObject({
      kind: 'clear',
      blockers: [],
      notes: ['2 workflow runs wait for approval; the checks they start are not counted yet.'],
    })
  })

  it('says one run in the singular', () => {
    const verdict = verdictOf([PASSED, { name: 'CI', status: 'pending', waitingOn: APPROVAL }])

    expect(verdict).toMatchObject({
      notes: ['1 workflow run waits for approval; the checks it starts are not counted yet.'],
    })
  })
})
