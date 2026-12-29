import {
  Archive,
  Brain,
  CalendarClock,
  ChartColumn,
  CircleDot,
  GitPullRequest,
  type LucideIcon,
  Network,
  PackageOpen,
  Pickaxe,
  Sparkles,
  Waypoints,
} from 'lucide-react'
import type { SidebarPageId } from './sidebar-pages'

/**
 * A Sidebar page's icon, wherever the page is named: its row in the sidebar and its entry in the
 * command palette. They are the icons Settings used for the same tabs; Usage & Cost keeps the one
 * its footer button had.
 */
export const SIDEBAR_PAGE_ICONS: Readonly<Record<SidebarPageId, LucideIcon>> = {
  'pull-requests': GitPullRequest,
  issues: CircleDot,
  scheduled: CalendarClock,
  memory: Brain,
  usage: ChartColumn,
  archived: Archive,
  skills: Sparkles,
  agents: Pickaxe,
  extensions: PackageOpen,
  mcp: Network,
  waggle: Waypoints,
}
