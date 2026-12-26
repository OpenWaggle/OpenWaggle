import { describe, expect, it } from 'vitest'
import { SIDEBAR_PAGE_IDS } from '@/shared/lib/sidebar-pages'
import { movePageTo, pagePositionAnnouncement } from '../sidebar-page-order'

describe('movePageTo', () => {
  it('moves a page to the index, every other page keeping its order', () => {
    expect(movePageTo(['scheduled', 'memory', 'usage', 'archived'], 'archived', 1)).toEqual([
      'scheduled',
      'archived',
      'memory',
      'usage',
    ])
    expect(movePageTo(['scheduled', 'memory', 'usage', 'archived'], 'scheduled', 2)).toEqual([
      'memory',
      'usage',
      'scheduled',
      'archived',
    ])
  })

  it('clamps an index past either end', () => {
    expect(movePageTo(['scheduled', 'memory', 'usage'], 'memory', -3)).toEqual([
      'memory',
      'scheduled',
      'usage',
    ])
    expect(movePageTo(['scheduled', 'memory', 'usage'], 'memory', 9)).toEqual([
      'scheduled',
      'usage',
      'memory',
    ])
  })

  it('leaves the order alone for a page it does not hold', () => {
    const order = ['scheduled', 'memory'] as const
    expect(movePageTo(order, 'waggle', 0)).toBe(order)
  })
})

describe('pagePositionAnnouncement', () => {
  it('names the page and its place', () => {
    expect(pagePositionAnnouncement(SIDEBAR_PAGE_IDS, 'memory')).toBe('Memory, 3 of 10')
  })
})
