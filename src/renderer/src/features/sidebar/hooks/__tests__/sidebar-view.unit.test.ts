import { describe, expect, it } from 'vitest'
import { SIDEBAR_PAGE_IDS } from '@/shared/lib/sidebar-pages'
import { activeViewFromPathname } from '../sidebar-view'

const CASES: readonly (readonly [string, 'chat' | 'page' | 'settings'])[] = [
  ['/settings', 'settings'],
  ['/settings/worktrees', 'settings'],
  ['/', 'chat'],
  ['/sessions/abc', 'chat'],
  // ADR 0091: these only redirect to their pages now. A page keeps the sidebar.
  ['/usage', 'chat'],
  ['/skills', 'chat'],
  ['/agents', 'chat'],
  ['/settingsish', 'chat'],
  ...SIDEBAR_PAGE_IDS.map((page) => [`/pages/${page}`, 'page'] as const),
]

describe('activeViewFromPathname', () => {
  it.each(CASES)('%s is the %s view', (pathname, view) => {
    expect(activeViewFromPathname(pathname)).toBe(view)
  })
})
