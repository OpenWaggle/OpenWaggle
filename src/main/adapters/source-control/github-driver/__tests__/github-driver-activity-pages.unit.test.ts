import { describe, expect, it } from 'vitest'
import { data, githubDriver, TARGET } from './github-driver-fixtures'

/*
 * A timeline read across pages (#743 QA round 2). GitHub's cursor does not hold its place among
 * commits with one committedDate: OpenWaggle/OpenWaggle#743's second page of 100 began two items
 * early, so github-driver-activity.ts answered ea346df and 2f7e9da twice and the window drew two
 * rows on one React key. The reply below is that boundary as GitHub sent it, cut to four commits.
 */

const COMMITTED_AT = '2026-12-26T14:32:12Z'

/** A `PullRequestCommit` timeline item, with its node id as GitHub sent it for #743. */
function commit(oid: string, idTail: string) {
  return {
    __typename: 'PullRequestCommit',
    id: `PURC_lADORSWg-M8AAAABZyvKmNoAK${idTail}`,
    commit: {
      abbreviatedOid: oid,
      messageHeadline: `Commit ${oid}`,
      committedDate: COMMITTED_AT,
      author: { user: null },
    },
  }
}

const D1A5AE = commit('2d1a5ae', 'DJkMWE1YWUzYjFkZmI3YWZlMWFmMmU0N2M2NmM1NTQxMzRkOGEzNGE')
const EA346DF = commit('ea346df', 'GVhMzQ2ZGYyMWZkMmIxZjZhNzUxMWFjNmU4YmZmNTQzMGQ5M2YyYWI')
const F7E9DA = commit('2f7e9da', 'DJmN2U5ZGEzMWMzZDRjMzIzMGU0ZDVjZWVjNWY0M2Y4ZTYxY2UxNmY')
const EB059A = commit('9eb059a', 'DllYjA1OWE0YzUzZDY3NzVkOTI5ZGU5MzkzMDcyOGNiMDlmMGZhMDg')

const DONE = { hasNextPage: false, endCursor: null }
const NONE = { pageInfo: DONE, nodes: [] }

const FIRST_PAGE = data({
  repository: {
    pullRequest: {
      comments: NONE,
      reviews: NONE,
      reviewThreads: NONE,
      timelineItems: {
        pageInfo: { hasNextPage: true, endCursor: 'Y3Vyc29yOnYyOpPPAAABnA' },
        nodes: [D1A5AE, EA346DF, F7E9DA],
      },
    },
  },
})

// GitHub asks again only for the timeline, and starts it two items early.
const SECOND_PAGE = data({
  repository: {
    pullRequest: { timelineItems: { pageInfo: DONE, nodes: [EA346DF, F7E9DA, EB059A] } },
  },
})

describe('a GitHub timeline read across pages', () => {
  it('lists each event once, where it was first read, and says the read may be short', async () => {
    const { driver, requests } = githubDriver([FIRST_PAGE, SECOND_PAGE])

    const read = await driver.activity?.(TARGET)
    const timeline = read?.ok === true ? read.value.timeline : []

    expect(requests).toHaveLength(2)
    expect(timeline.map((event) => event.text)).toEqual([
      'Added commit 2d1a5ae: Commit 2d1a5ae',
      'Added commit ea346df: Commit ea346df',
      'Added commit 2f7e9da: Commit 2f7e9da',
      'Added commit 9eb059a: Commit 9eb059a',
    ])
    expect(new Set(timeline.map((event) => event.id)).size).toBe(timeline.length)
    expect(read?.ok === true && read.value.truncated).toBe(true)
  })
})
