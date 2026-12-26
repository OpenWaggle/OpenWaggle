import { describe, expect, it } from 'vitest'
import { parseSidebarPageRouteSearch } from '../-sidebar-page-route-search'

describe('parseSidebarPageRouteSearch', () => {
  it('keeps the selected request and the detail’s tab, and nothing else', () => {
    expect(
      parseSidebarPageRouteSearch({
        request: ' https://github.com/acme/jotter/pull/7 ',
        tab: 'checks',
        other: 'x',
      }),
    ).toEqual({ request: 'https://github.com/acme/jotter/pull/7', tab: 'checks' })
  })

  it('drops a value that is empty, too long or not text', () => {
    expect(parseSidebarPageRouteSearch({ request: 'x'.repeat(4097), tab: 'y'.repeat(33) })).toEqual(
      { request: undefined, tab: undefined },
    )
    expect(parseSidebarPageRouteSearch({ request: '  ', tab: 4 })).toEqual({
      request: undefined,
      tab: undefined,
    })
    expect(parseSidebarPageRouteSearch({})).toEqual({ request: undefined, tab: undefined })
  })
})
