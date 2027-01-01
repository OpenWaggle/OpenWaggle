import { describe, expect, it } from 'vitest'
import { kindOfAddress, restoredSearch, searchFor, steppedKind } from '../page-address'

const NO_ITEMS = { 'pull-requests': null, issues: null } as const
const REQUEST = 'https://github.com/acme/widgets/pull/7'
const ISSUE = 'https://github.com/acme/widgets/issues/42'

describe('kindOfAddress', () => {
  it.each([
    [
      'a request opens Pull requests, whatever tab was last',
      { request: REQUEST },
      'issues',
      'pull-requests',
    ],
    ['an issue opens Issues, whatever tab was last', { issue: ISSUE }, 'pull-requests', 'issues'],
    ['a named tab opens that tab', { kind: 'issues' }, 'pull-requests', 'issues'],
    ['a bare link opens the tab left last', {}, 'issues', 'issues'],
    [
      'a name the page does not know falls back to the tab left last',
      { kind: 'epics' },
      'issues',
      'issues',
    ],
    [
      'a request wins over a named tab',
      { request: REQUEST, kind: 'issues' },
      'issues',
      'pull-requests',
    ],
  ] as const)('%s', (_name, address, last, expected) => {
    expect(kindOfAddress(address, last)).toBe(expected)
  })
})

describe('searchFor', () => {
  it('names the item on its own tab, or the tab alone', () => {
    expect(searchFor('pull-requests', REQUEST)).toEqual({ request: REQUEST })
    expect(searchFor('issues', ISSUE)).toEqual({ issue: ISSUE })
    expect(searchFor('issues', null)).toEqual({ kind: 'issues' })
  })
})

describe('restoredSearch', () => {
  it('sends a bare link to the item left open on the tab it shows', () => {
    const last = { kind: 'issues', selected: { 'pull-requests': REQUEST, issues: ISSUE } } as const
    expect(restoredSearch({}, last)).toEqual({ issue: ISSUE })
    expect(restoredSearch({ kind: 'pull-requests' }, last)).toEqual({ request: REQUEST })
  })

  it('leaves a link that opens an item, and a tab with nothing open, where they are', () => {
    const last = { kind: 'issues', selected: { 'pull-requests': REQUEST, issues: null } } as const
    expect(restoredSearch({ request: REQUEST }, last)).toBeNull()
    expect(restoredSearch({}, last)).toBeNull()
    expect(restoredSearch({}, { kind: 'pull-requests', selected: NO_ITEMS })).toBeNull()
  })
})

describe('steppedKind', () => {
  it('wraps between the two tabs in either direction', () => {
    expect(steppedKind('pull-requests', 1)).toBe('issues')
    expect(steppedKind('issues', 1)).toBe('pull-requests')
    expect(steppedKind('pull-requests', -1)).toBe('issues')
    expect(steppedKind('issues', -1)).toBe('pull-requests')
  })
})
