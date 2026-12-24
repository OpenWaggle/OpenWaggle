import type { ChangeRequestSummary } from '@shared/types/change-request-hosted'
import { fromPartial } from '@total-typescript/shoehorn'
import { describe, expect, it } from 'vitest'
import { listedChangeRequestOf } from '../change-request-operations'

// The Composer's `#` list names each request's author, which the list once dropped.
describe("a repository's listed change request", () => {
  const summary = fromPartial<ChangeRequestSummary>({
    title: 'Fix the login page',
    url: 'https://github.com/acme/app/pull/12',
    baseRef: 'main',
    headRef: 'fix-login',
    state: 'open',
    number: 12,
    author: 'octocat',
    headCommit: 'abc123',
  })

  it('keeps the author and the fields the window read before', () => {
    expect(listedChangeRequestOf(summary)).toEqual({
      title: 'Fix the login page',
      url: 'https://github.com/acme/app/pull/12',
      baseRef: 'main',
      headRef: 'fix-login',
      state: 'open',
      author: 'octocat',
    })
  })

  it('says so when the host named no author', () => {
    expect(listedChangeRequestOf({ ...summary, author: null }).author).toBeNull()
  })
})
