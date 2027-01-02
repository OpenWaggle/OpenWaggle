import { describe, expect, it } from 'vitest'
import {
  cachedListReadAt,
  pendingListHosts,
  pullRequestListContent,
  type ViewRead,
} from '../pull-request-list-content'
import {
  groupCountLabel,
  groupCountWords,
  groupOf,
  knownHosts,
  loadedValues,
  newestFirst,
  tabView,
  viewTab,
} from '../pull-request-list-model'
import { hostFailure, hostRows, pageList, pageRow } from './pull-requests.test-utils'

const urls = (rows: readonly { readonly url: string }[]) => rows.map((row) => row.url)
const read = (result: ViewRead['result'], error: unknown = null) => ({ result, error })

describe('the tabs and the views they read', () => {
  it('reads "involved" for All and the view itself for the others, and back', () => {
    expect(tabView('all')).toBe('involved')
    expect(tabView('mine')).toBe('mine')
    expect(viewTab('involved')).toBe('all')
    expect(viewTab('review-requested')).toBe('review-requested')
  })
})

describe('groupOf', () => {
  it('lists every host newest first, notes the hosts with more and the ones that failed', () => {
    const list = pageList(
      hostRows([pageRow(1), pageRow(3)], { nextCursor: 'c-2' }),
      hostRows([pageRow(2, { url: 'https://gitlab.example/x/-/merge_requests/2' })], {
        host: 'gitlab.example',
      }),
      hostFailure('not-authenticated', 'ghe.example'),
    )

    const group = groupOf('mine', list)

    expect(group.rows.map((row) => row.number)).toEqual([3, 2, 1])
    expect(group.more).toEqual([{ host: 'github.com', cursor: 'c-2' }])
    expect(group.failures.map((failure) => failure.host)).toEqual(['ghe.example'])
    expect(groupCountLabel(group)).toBe('3+')
    expect(groupCountWords(group)).toBe(', 3 requests, more to show')
  })

  it('says a host cannot tell what waits on review, but leaves it out of "involved"', () => {
    const list = pageList(hostRows([pageRow(1)]), hostFailure('unsupported'))

    expect(groupOf('review-requested', list).failures).toHaveLength(1)
    expect(groupOf('involved', list).failures).toEqual([])
  })

  it('keeps only the rows the search matches, and marks none of the others as shown', () => {
    const list = pageList(
      hostRows([pageRow(1, { title: 'Fix the parser' }), pageRow(2, { title: 'Add a theme' })]),
    )

    const group = groupOf('mine', list, new Set(), undefined, 'PARSER')

    expect(group.rows.map((row) => row.number)).toEqual([1])
  })

  it('drops the rows another group shows', () => {
    const group = groupOf(
      'involved',
      pageList(hostRows([pageRow(1), pageRow(2)])),
      new Set([pageRow(1).url]),
    )
    expect(urls(group.rows)).toEqual([pageRow(2).url])
  })

  it('puts a request with no time last', () => {
    expect(
      newestFirst([pageRow(1, { updatedAt: null }), pageRow(2)]).map((row) => row.number),
    ).toEqual([2, 1])
  })
})

describe('pullRequestListContent', () => {
  const empty = read(pageList())

  it('waits for every view the tab reads, and shows the first read error', () => {
    expect(
      pullRequestListContent(
        'mine',
        { 'review-requested': empty, mine: read(null), involved: empty },
        false,
      ),
    ).toEqual({ kind: 'loading' })
    const error = new Error('Host gone')
    expect(
      pullRequestListContent(
        'all',
        { 'review-requested': read(null, error), mine: empty, involved: empty },
        false,
      ),
    ).toEqual({ kind: 'error', error })
  })

  it('tells no host from nothing matching the filters', () => {
    const reads = { 'review-requested': empty, mine: empty, involved: empty }
    expect(pullRequestListContent('all', reads, false)).toEqual({ kind: 'no-host' })
    expect(pullRequestListContent('all', reads, true)).toEqual({
      kind: 'empty',
      filtered: true,
      shared: [],
    })
  })

  it('groups All as review, mine, then the rest of "involved", each request once', () => {
    const content = pullRequestListContent(
      'all',
      {
        'review-requested': read(pageList(hostRows([pageRow(1)]))),
        mine: read(pageList(hostRows([pageRow(2)]))),
        involved: read(pageList(hostRows([pageRow(1), pageRow(2), pageRow(3)]))),
      },
      false,
    )

    expect(content.kind).toBe('groups')
    if (content.kind !== 'groups') return
    expect(
      content.groups.map((group) => [group.view, group.rows.map((row) => row.number)]),
    ).toEqual([
      ['review-requested', [1]],
      ['mine', [2]],
      ['involved', [3]],
    ])
  })

  it('says a host that failed alike in every view once, above the groups', () => {
    const failed = hostFailure('rate-limited', 'github.com')
    const content = pullRequestListContent(
      'all',
      {
        'review-requested': read(pageList(failed, hostFailure('unsupported'))),
        mine: read(pageList(failed)),
        involved: read(pageList(failed, hostFailure('unsupported'))),
      },
      false,
    )

    expect(content.kind).toBe('groups')
    if (content.kind !== 'groups') return
    expect(content.shared.map((failure) => failure.host)).toEqual(['github.com'])
    expect(content.groups.map((group) => group.failures.map((failure) => failure.host))).toEqual([
      ['gitlab.com'],
      [],
      [],
    ])
  })

  it('shows answered groups immediately on All while sibling views are still loading', () => {
    const content = pullRequestListContent(
      'all',
      {
        'review-requested': read(pageList(hostRows([pageRow(1)]))),
        mine: read(null),
        involved: read(null),
      },
      false,
    )

    expect(content.kind).toBe('groups')
    if (content.kind !== 'groups') return
    expect(content.groups.map((group) => group.view)).toEqual(['review-requested'])
    expect(content.pendingViews).toEqual(['mine', 'involved'])
  })

  it('reports oldest cachedAt and distinct pending hosts across active views', () => {
    const reads = {
      'review-requested': {
        result: pageList(hostRows([pageRow(1)])),
        error: null,
        cachedAt: 2_000,
        pendingHosts: ['github.com'],
      },
      mine: {
        result: pageList(hostRows([pageRow(2)])),
        error: null,
        cachedAt: 1_000,
        pendingHosts: ['github.com', 'gitlab.example.test'],
      },
      involved: { result: null, error: null, cachedAt: null, pendingHosts: [] },
    }
    expect(cachedListReadAt('all', reads)).toBe(1_000)
    expect(cachedListReadAt('review-requested', reads)).toBe(2_000)
    expect(pendingListHosts('all', reads)).toEqual(['github.com', 'gitlab.example.test'])
  })

  it('stays loading when a faster host answers empty while a slower host is still pending', () => {
    const reads = {
      'review-requested': {
        result: pageList(hostRows([])),
        error: null,
        pendingHosts: ['source.tanstack.com'],
      },
      mine: {
        result: pageList(hostRows([])),
        error: null,
        pendingHosts: ['source.tanstack.com'],
      },
      involved: {
        result: pageList(hostRows([])),
        error: null,
        pendingHosts: ['source.tanstack.com'],
      },
    }
    expect(pullRequestListContent('all', reads, false)).toEqual({ kind: 'loading' })
    expect(pullRequestListContent('mine', reads, false)).toEqual({ kind: 'loading' })
  })

  it('surfaces the first IPC error without pushing a second errored view into pendingViews or hiding behind empty', () => {
    const first = new Error('Host gone')
    const second = new Error('Second failure')
    expect(
      pullRequestListContent(
        'all',
        {
          'review-requested': read(null, first),
          mine: read(null, second),
          involved: read(pageList(hostRows([]))),
        },
        false,
      ),
    ).toEqual({ kind: 'error', error: first })

    expect(
      pullRequestListContent(
        'all',
        {
          'review-requested': read(pageList(hostRows([]))),
          mine: read(null, first),
          involved: read(pageList(hostRows([]))),
        },
        false,
      ),
    ).toEqual({ kind: 'error', error: first })
  })
})

describe('what the loaded rows offer the menus', () => {
  it('lists each host once in the order heard, and the labels and authors sorted', () => {
    const list = pageList(
      hostRows([
        pageRow(1, { author: 'zed', labels: [{ name: 'bug' }] }),
        pageRow(2, { author: 'amy', labels: [{ name: 'api' }] }),
      ]),
      hostFailure('unknown'),
    )

    expect(knownHosts([list, null, list])).toEqual([
      { host: 'github.com', provider: 'github' },
      { host: 'gitlab.com', provider: 'gitlab' },
    ])
    expect(loadedValues([list])).toEqual({
      labels: ['api', 'bug'],
      authors: ['amy', 'zed'],
      projects: ['/work/jotter'],
    })
  })
})
