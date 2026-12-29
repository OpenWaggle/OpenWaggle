/**
 * The Sidebar pages (ADR 0093): places the person returns to, each with a row in the sidebar's
 * Pages section and a route that opens in the main area beside the sidebar.
 *
 * The order here is the default order of the rows. The person's own order is a sidebar view
 * preference; this list is also what a saved order is checked against, so a page added later
 * appears at the end and a removed one is dropped. Pull requests is the exception for an install
 * that never arranged its pages (`sanitizePageOrder`).
 */
export const SIDEBAR_PAGE_IDS = [
  'pull-requests',
  'issues',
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
  'pull-requests': 'Pull requests',
  issues: 'Issues',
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

export function isSidebarPageId(value: string): value is SidebarPageId {
  return SIDEBAR_PAGE_IDS.some((id) => id === value)
}
