/** The request detail's tabs, in their order (issue #702, story 39). */
export const DETAIL_TABS = ['conversation', 'code', 'checks', 'commits'] as const
export type DetailTab = (typeof DETAIL_TABS)[number]

/** The tab the detail opens on when the route names none. */
export const DEFAULT_DETAIL_TAB: DetailTab = 'conversation'

function isDetailTab(value: unknown): value is DetailTab {
  return DETAIL_TABS.some((tab) => tab === value)
}

/** The tab a route's `tab` search value names; the default for a missing or unknown one. */
export function detailTabOf(value: unknown) {
  return isDetailTab(value) ? value : DEFAULT_DETAIL_TAB
}

/** The `tab` search value for a tab: absent for the default, so a plain link stays plain. */
export function detailTabSearchValue(tab: DetailTab) {
  return tab === DEFAULT_DETAIL_TAB ? undefined : tab
}

/** What a tab's label adds: a figure, its tone, and the words a screen reader hears instead. */
export interface DetailTabCount {
  readonly text: string
  readonly tone?: string
  readonly spoken: string
}
