import type { ChangeRequestHostList, ChangeRequestPageRow } from '@shared/types/change-request-page'
import type { SourceControlProviderId } from '@shared/types/change-request'
import { MAX_LINKED_SESSION_KEYS } from '@shared/types/change-request-linked-sessions'
import { describe, expect, it } from 'vitest'
import { type ViewRead, pullRequestListContent } from '../pull-request-list-content'
import { groupCountLabel, groupOf } from '../pull-request-list-model'
import { linkedSessionUrls, rowKeys, syncedCopiesOf } from '../pull-request-synced-rows'
import { pageList, pageRow } from './pull-requests.test-utils'

/* One row for a request synced between GitHub and TanStack Source (ADR 0109). */

const HOST: Readonly<Record<SourceControlProviderId, string>> = {
  github: 'github.com',
  'tanstack-source': 'source.tanstack.com',
  gitlab: 'gitlab.com',
}

function copyOn(
  provider: SourceControlProviderId,
  number: number,
  overrides: Partial<ChangeRequestPageRow> = {},
) {
  const owner = provider === 'tanstack-source' ? '@acme' : 'acme'
  const path = provider === 'gitlab' ? '-/merge_requests' : 'pull'
  return pageRow(number, {
    url: `https://${HOST[provider]}/${owner}/widgets/${path}/${String(number)}`,
    repository: { provider, host: HOST[provider], owner: 'acme', repository: 'widgets' },
    headCommit: 'b157c0f',
    projectPath: null,
    ...overrides,
  })
}

function hostPart(provider: SourceControlProviderId, rows: readonly ChangeRequestPageRow[]) {
  const part: ChangeRequestHostList = {
    provider,
    host: HOST[provider],
    scope: 'host',
    capabilities: null,
    outcome: { ok: true, value: { items: rows, nextCursor: null } },
  }
  return part
}

function read(...parts: ChangeRequestHostList[]) {
  const value: ViewRead = { result: pageList(...parts), error: null, readAt: 1 }
  return value
}

/** One view of both hosts, its group, and what each row opens. */
function oneView(github: ChangeRequestPageRow, source: ChangeRequestPageRow) {
  const list = pageList(hostPart('github', [github]), hostPart('tanstack-source', [source]))
  const group = groupOf('mine', list, new Set(), syncedCopiesOf([list]))
  return group.rows.map((row) => [row.url, row.otherCopy?.url ?? null])
}

const GITHUB_7 = 'https://github.com/acme/widgets/pull/7'
const SOURCE_7 = 'https://source.tanstack.com/@acme/widgets/pull/7'

describe('which copy a synced row opens', () => {
  // Failed against synced-change-requests.ts `openedCopy` answering the GitHub copy always.
  it("opens the TanStack Source copy when the project's origin names it", () => {
    const rows = oneView(copyOn('github', 7), copyOn('tanstack-source', 7, { projectPath: '/w' }))

    expect(rows).toEqual([[SOURCE_7, GITHUB_7]])
  })

  // Regression guard (#702): matching a project by its secondary `github` remote must still open
  // the TanStack Source copy first when `origin` points to TanStack Source.
  it('still opens TanStack Source when one project has origin on Source and a secondary github remote', () => {
    const rows = oneView(
      copyOn('github', 7, { projectPath: '/w', projectMatchedByOrigin: false }),
      copyOn('tanstack-source', 7, { projectPath: '/w', projectMatchedByOrigin: true }),
    )

    expect(rows).toEqual([[SOURCE_7, GITHUB_7]])
  })

  it.each([
    ['neither copy is a project', null, null],
    ['both copies are projects', '/w/gh', '/w/src'],
    ["the project's origin names GitHub", '/w', null],
  ])('opens the GitHub copy when %s', (_case, githubProject, sourceProject) => {
    const rows = oneView(
      copyOn('github', 7, { projectPath: githubProject }),
      copyOn('tanstack-source', 7, { projectPath: sourceProject }),
    )

    expect(rows).toEqual([[GITHUB_7, SOURCE_7]])
  })

  it('opens the GitHub copy when origin is GitHub and Source matches only a secondary remote', () => {
    const rows = oneView(
      copyOn('github', 7, { projectPath: '/w', projectMatchedByOrigin: true }),
      copyOn('tanstack-source', 7, { projectPath: '/w', projectMatchedByOrigin: false }),
    )

    expect(rows).toEqual([[GITHUB_7, SOURCE_7]])
  })

  // Regression guard (#702 Round 1 review): when neither copy matched origin, fall back to the
  // copy that matched a project via a secondary remote before defaulting to GitHub.
  it('opens TanStack Source when neither matches origin and only Source matches a secondary remote', () => {
    const rows = oneView(
      copyOn('github', 7, { projectPath: null }),
      copyOn('tanstack-source', 7, { projectPath: '/w', projectMatchedByOrigin: false }),
    )

    expect(rows).toEqual([[SOURCE_7, GITHUB_7]])
  })
})

describe('counting a synced request once', () => {
  // Failed against pull-request-list-model.ts `groupOf`, which pushed every host's rows.
  it('draws one row in a view that lists both copies, and counts it once', () => {
    const list = pageList(
      hostPart('github', [copyOn('github', 7)]),
      hostPart('tanstack-source', [copyOn('tanstack-source', 7), copyOn('tanstack-source', 8)]),
    )
    const group = groupOf('mine', list, new Set(), syncedCopiesOf([list]))

    expect(group.rows.map((row) => row.url)).toEqual([
      'https://source.tanstack.com/@acme/widgets/pull/8',
      GITHUB_7,
    ])
    expect(groupCountLabel(group)).toBe('2')
  })

  it('keeps two rows when the heads differ', () => {
    const rows = oneView(
      copyOn('github', 7),
      copyOn('tanstack-source', 7, { headCommit: '05ac9e2' }),
    )

    expect(rows).toEqual([
      [GITHUB_7, null],
      [SOURCE_7, null],
    ])
  })

  it('never joins a GitLab request to anything', () => {
    const list = pageList(
      hostPart('github', [copyOn('github', 7)]),
      hostPart('gitlab', [copyOn('gitlab', 7)]),
    )

    expect(groupOf('mine', list, new Set(), syncedCopiesOf([list])).rows).toHaveLength(2)
  })

  // Failed against pull-request-list-model.ts `groupOf` drawing each host's row as it came
  // (`rowOf` without the pairs every view read): two rows under All, and "Mine 2".
  it("shows a request once under All when one host asked for the person's review", () => {
    const review = read(hostPart('github', [copyOn('github', 7)]))
    const mine = read(
      hostPart('github', [copyOn('github', 7)]),
      hostPart('tanstack-source', [copyOn('tanstack-source', 7)]),
    )
    const involved = read()
    const copies = syncedCopiesOf([review.result, mine.result, involved.result])

    const content = pullRequestListContent(
      'all',
      { 'review-requested': review, mine, involved },
      false,
      copies,
    )

    expect(content.kind === 'groups' && content.groups.map((group) => group.rows.length)).toEqual([
      1, 0, 0,
    ])
    // The review group's row is the synced one, though that view's Source host did not list it.
    expect(content.kind === 'groups' && content.groups[0]?.rows[0]?.otherCopy?.url).toBe(SOURCE_7)
    // Each tab counts by its own view: "Mine" counts the request once.
    expect(groupCountLabel(groupOf('mine', mine.result ?? pageList(), new Set(), copies))).toBe('1')
  })

  // Failed against pull-request-synced-rows.ts `syncedCopiesOf` keeping the first row of an
  // address: the review view's Source row, with no head, hid the head "Mine" read for it.
  it('pairs a Source row one view read with no head, by the head another view read', () => {
    const review = pageList(
      hostPart('tanstack-source', [copyOn('tanstack-source', 7, { headCommit: null })]),
    )
    const mine = pageList(
      hostPart('github', [copyOn('github', 7)]),
      hostPart('tanstack-source', [copyOn('tanstack-source', 7)]),
    )

    const copies = syncedCopiesOf([review, mine, null])

    expect([...copies.keys()]).toEqual([GITHUB_7, SOURCE_7])
    expect(
      groupOf('review-requested', review, new Set(), copies).rows.map((row) => row.url),
    ).toEqual([GITHUB_7])
  })
})

describe("a row's React key", () => {
  const KEY_7 = 'request:acme/widgets#7'

  // Pins pull-request-synced-rows.ts `claimOrder`: a parted pair's GitHub row keeps the element
  // its joined row had, whichever copy the list sorted first.
  it("keeps the request's key on the GitHub copy when a pair parts", () => {
    const source = copyOn('tanstack-source', 7, { headCommit: '05ac9e2' })

    expect(rowKeys([source, copyOn('github', 7)])).toEqual([SOURCE_7, KEY_7])
  })

  it('keys a second host of the same provider, and a GitLab row, by address', () => {
    const enterprise = copyOn('github', 7, {
      url: 'https://git.acme.test/acme/widgets/pull/7',
      repository: {
        provider: 'github',
        host: 'git.acme.test',
        owner: 'acme',
        repository: 'widgets',
      },
    })
    const gitlab = copyOn('gitlab', 7)

    expect(rowKeys([copyOn('github', 7), enterprise, gitlab])).toEqual([
      KEY_7,
      enterprise.url,
      gitlab.url,
    ])
  })
})

describe("a synced row's place in the list", () => {
  // Failed against pull-request-synced-rows.ts `rowOf` taking the opened copy's time: the row
  // sorted by GitHub's older time, below a request changed between the two copies' times.
  it('sorts a synced row by the later time of its two copies', () => {
    const list = pageList(
      hostPart('github', [copyOn('github', 7, { updatedAt: '2027-01-01T10:00:00Z' })]),
      hostPart('tanstack-source', [
        copyOn('tanstack-source', 7, { updatedAt: '2027-01-03T10:00:00Z' }),
        copyOn('tanstack-source', 8, { updatedAt: '2027-01-02T10:00:00Z', headCommit: null }),
      ]),
    )

    const rows = groupOf('mine', list, new Set(), syncedCopiesOf([list])).rows

    expect(rows.map((row) => [row.url, row.updatedAt])).toEqual([
      [GITHUB_7, '2027-01-03T10:00:00Z'],
      ['https://source.tanstack.com/@acme/widgets/pull/8', '2027-01-02T10:00:00Z'],
    ])
  })
})

describe("the addresses a group's linked Sessions read asks for", () => {
  // Failed against `rows.flatMap(rowUrls)`, the order hooks/useRowsLinkedSessions.ts asked in:
  // with joined rows, the read's first 100 addresses stopped at the 50th row, and the rows below
  // it showed no Sessions.
  it("asks for every row's own copy before any other copy", () => {
    const rows = Array.from({ length: MAX_LINKED_SESSION_KEYS }, (_, index) => ({
      ...copyOn('github', index + 1),
      otherCopy: copyOn('tanstack-source', index + 1),
    }))

    const asked = linkedSessionUrls(rows).slice(0, MAX_LINKED_SESSION_KEYS)

    expect(asked).toEqual(rows.map((row) => row.url))
  })
})
