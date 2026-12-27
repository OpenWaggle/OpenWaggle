import { describe, expect, it } from 'vitest'
import { pullDetail } from '../tanstack-source-driver/source-driver-pull'
import type { SourcePull } from '../tanstack-source-driver/source-driver-schemas'

/*
 * A TanStack Source request names its merge methods while it is open or a draft, even when Source
 * refuses the merge, as GitHub's and GitLab's drivers do: the window then shows a dimmed Merge
 * with the reason. A closed or merged request names none.
 */

const REPOSITORY = {
  provider: 'tanstack-source',
  host: 'source.example.com',
  owner: 'acme',
  repository: 'app',
} as const
const METHODS = ['merge', 'squash', 'rebase']

function pull(overrides: Partial<SourcePull> = {}) {
  const value: SourcePull = {
    number: 7,
    title: 'Fix',
    state: 'open',
    draft: false,
    author: 'octo',
    labels: [],
    base: 'main',
    head: 'fix',
    headSha: 'abc1234',
    createdAt: 0,
    body: null,
    ...overrides,
  }
  return value
}

function mergeOf(
  overrides: Partial<SourcePull>,
  mergeChecks: { mayMerge: boolean; refusal?: string } | null,
) {
  return pullDetail(REPOSITORY, {
    pull: pull(overrides),
    checks: [],
    mergeChecks: mergeChecks === null ? null : { checks: [], ...mergeChecks },
    files: null,
  }).merge
}

describe('the merge methods of a TanStack Source request', () => {
  it('names them when Source refuses the merge of an open request', () => {
    expect(mergeOf({}, { mayMerge: false, refusal: 'Required check Lint failed.' })).toEqual({
      allowed: false,
      reason: 'Required check Lint failed.',
      methods: METHODS,
    })
  })

  it('names them for a draft, as GitHub does, with why it cannot merge', () => {
    expect(mergeOf({ draft: true }, { mayMerge: true })).toEqual({
      allowed: false,
      reason: 'The pull request is a draft.',
      methods: METHODS,
    })
  })

  it('names them while Source has not said whether it may merge', () => {
    expect(mergeOf({}, null)).toMatchObject({ allowed: false, methods: METHODS })
  })

  it('names them when the merge is allowed', () => {
    expect(mergeOf({}, { mayMerge: true })).toEqual({
      allowed: true,
      reason: null,
      methods: METHODS,
    })
  })

  it.each(['closed', 'merged'] as const)('names none for a %s request', (state) => {
    expect(mergeOf({ state }, { mayMerge: false })).toEqual({
      allowed: false,
      reason: `The pull request is ${state}.`,
      methods: [],
    })
  })
})
