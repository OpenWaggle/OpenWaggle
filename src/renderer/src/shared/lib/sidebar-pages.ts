/**
 * The Sidebar pages (ADR 0093): places the person returns to, each with a row in the sidebar's
 * Pages section and a route that opens in the main area beside the sidebar.
 *
 * The order here is the default order of the rows. The person's own order is a sidebar view
 * preference; this list is also what a saved order is checked against, so a page added later
 * appears at the end and a removed one is dropped. Pull requests & Issues is the exception for an
 * install that never arranged its pages (`sanitizePageOrder`). One page holds both kinds: the
 * Pull requests page and the Issues page were two, and their old addresses open it on their tab
 * (`LEGACY_SIDEBAR_PAGE_KINDS`).
 */
export const SIDEBAR_PAGE_IDS = [
  'pull-requests-issues',
  'scheduled',
  'memory',
  'usage',
  'archived',
  'skills',
  'agents',
  'extensions',
  'mcp',
  'waggle',
] as const

export type SidebarPageId = (typeof SIDEBAR_PAGE_IDS)[number]

export const SIDEBAR_PAGE_LABELS: Readonly<Record<SidebarPageId, string>> = {
  'pull-requests-issues': 'Pull requests & Issues',
  scheduled: 'Scheduled tasks',
  memory: 'Memory',
  usage: 'Usage & Cost',
  archived: 'Archived items',
  skills: 'Skills',
  agents: 'Agents',
  extensions: 'Extensions',
  mcp: 'MCP',
  waggle: 'Waggle Mode',
}

/** Rows the Pages section shows above its More row when the window has room. */
export const SIDEBAR_PAGES_SHOWN = 5

/** The page with the pull requests and the issues, one tab each. */
export const PULL_REQUESTS_ISSUES_PAGE_ID = 'pull-requests-issues' satisfies SidebarPageId

/**
 * The ids the two pages had before they became one, each with the tab its address opens. The
 * Pull requests page's id is also what a saved page order may still name, in the place it held.
 */
export const LEGACY_SIDEBAR_PAGE_KINDS = {
  'pull-requests': 'pull-requests',
  issues: 'issues',
} as const

export type LegacySidebarPageId = keyof typeof LEGACY_SIDEBAR_PAGE_KINDS

export function isLegacySidebarPageId(value: string): value is LegacySidebarPageId {
  return Object.keys(LEGACY_SIDEBAR_PAGE_KINDS).includes(value)
}

export function isSidebarPageId(value: string): value is SidebarPageId {
  return SIDEBAR_PAGE_IDS.some((id) => id === value)
}
