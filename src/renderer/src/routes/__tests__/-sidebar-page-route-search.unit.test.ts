import { describe, expect, it } from 'vitest'
import { parseSidebarPageRouteSearch } from '../-sidebar-page-route-search'

describe('parseSidebarPageRouteSearch', () => {
  it('keeps the selected request, selected issue, and detail tab, and nothing else', () => {
    expect(
      parseSidebarPageRouteSearch({
        request: ' https://github.com/acme/jotter/pull/7 ',
        issue: ' https://github.com/acme/widgets/issues/42 ',
        tab: 'checks',
        other: 'x',
      }),
    ).toEqual({
      request: 'https://github.com/acme/jotter/pull/7',
      issue: 'https://github.com/acme/widgets/issues/42',
      tab: 'checks',
    })
  })

  it('drops a value that is empty, too long or not text', () => {
    expect(
      parseSidebarPageRouteSearch({
        request: 'x'.repeat(4097),
        issue: 'z'.repeat(4097),
        tab: 'y'.repeat(33),
      }),
    ).toEqual({ request: undefined, issue: undefined, tab: undefined })
    expect(parseSidebarPageRouteSearch({ request: '  ', issue: '', tab: 4 })).toEqual({
      request: undefined,
      issue: undefined,
      tab: undefined,
    })
    expect(parseSidebarPageRouteSearch({})).toEqual({
      request: undefined,
      issue: undefined,
      tab: undefined,
    })
  })
})
