import type { ChangeRequestCapabilities } from '@shared/types/change-request-driver'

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

/**
 * The tabs a host can fill, in order (ADR 0109: the interface hides what a host lacks, a whole tab
 * included). Conversation is always there: it opens with the description, which every detail has;
 * without `activity` it shows the description alone.
 */
export function detailTabsFor(
  capabilities: Pick<ChangeRequestCapabilities, 'diff' | 'checks' | 'commits'>,
) {
  const fills: Readonly<Record<DetailTab, boolean>> = {
    conversation: true,
    code: capabilities.diff,
    checks: capabilities.checks,
    commits: capabilities.commits,
  }
  return DETAIL_TABS.filter((tab) => fills[tab])
}

/** The tab to show: the one asked for where the host has it, else the first there is. */
export function shownDetailTab(asked: DetailTab, tabs: readonly DetailTab[]) {
  return tabs.includes(asked) ? asked : (tabs[0] ?? DEFAULT_DETAIL_TAB)
}

/** What a tab's label adds: a figure, its tone, and the words a screen reader hears instead. */
export interface DetailTabCount {
  readonly text: string
  readonly tone?: string
  readonly spoken: string
}
