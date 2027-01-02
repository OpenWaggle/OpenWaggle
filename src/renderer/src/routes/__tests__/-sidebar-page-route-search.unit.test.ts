import { describe, expect, it } from 'vitest'
import { parseSidebarPageRouteSearch } from '../-sidebar-page-route-search'

describe('parseSidebarPageRouteSearch', () => {
  it('keeps the selected request, selected issue, page tab and detail tab, and nothing else', () => {
    expect(
      parseSidebarPageRouteSearch({
        request: ' https://github.com/acme/jotter/pull/7 ',
        issue: ' https://github.com/acme/widgets/issues/42 ',
        kind: ' issues ',
        tab: 'checks',
        other: 'x',
      }),
    ).toEqual({
      request: 'https://github.com/acme/jotter/pull/7',
      issue: 'https://github.com/acme/widgets/issues/42',
      kind: 'issues',
      tab: 'checks',
    })
  })

  it('drops a value that is empty, too long or not text', () => {
    expect(
      parseSidebarPageRouteSearch({
        request: 'x'.repeat(4097),
        issue: 'z'.repeat(4097),
        kind: 'k'.repeat(33),
        tab: 'y'.repeat(33),
      }),
    ).toEqual({ request: undefined, issue: undefined, kind: undefined, tab: undefined })
    expect(parseSidebarPageRouteSearch({ request: '  ', issue: '', kind: '', tab: 4 })).toEqual({
      request: undefined,
      issue: undefined,
      kind: undefined,
      tab: undefined,
    })
    expect(parseSidebarPageRouteSearch({})).toEqual({
      request: undefined,
      issue: undefined,
      kind: undefined,
      tab: undefined,
    })
  })
})
