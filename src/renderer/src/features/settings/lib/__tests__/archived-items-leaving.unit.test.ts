import { archivedItemKey } from '@shared/types/archived-items'
import { describe, expect, it } from 'vitest'
import { sessionItem, transcriptItem } from '../../components/__tests__/archived-section.test-utils'
import { withoutLeavingItems } from '../archived-items-leaving'

const SCOPE = 'list'

function leavingSession(item: typeof sessionItem | null) {
  return new Map([[archivedItemKey(sessionItem.ref), { ref: sessionItem.ref, item, scope: SCOPE }]])
}

describe('withoutLeavingItems', () => {
  it('takes a listed item out of the rows and the total', () => {
    const shown = { items: [sessionItem, transcriptItem], total: 2, facets: null }

    expect(withoutLeavingItems(shown, leavingSession(sessionItem), SCOPE, 0)).toEqual({
      items: [transcriptItem],
      total: 1,
      facets: null,
    })
  })

  // The list read after the Host's answer lands just before the change stops being shown.
  it('leaves the total alone once the list was read again without the item', () => {
    const shown = { items: [transcriptItem], total: 1, facets: null }

    expect(withoutLeavingItems(shown, leavingSession(sessionItem), SCOPE, 0)).toBe(shown)
  })

  it('counts out an item selected in this list before any page loaded it', () => {
    const shown = { items: [transcriptItem], total: 60, facets: null }

    expect(withoutLeavingItems(shown, leavingSession(null), SCOPE, 0).total).toBe(59)
    expect(withoutLeavingItems(shown, leavingSession(null), 'another list', 0)).toBe(shown)
  })
})
