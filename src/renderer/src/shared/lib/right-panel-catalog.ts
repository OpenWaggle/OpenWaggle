import type { ShortcutCommand } from '@shared/types/shortcuts'
import {
  CalendarClock,
  ChessQueen,
  FolderTree,
  GitCompare,
  Globe2,
  LayoutGrid,
  Link,
  type LucideIcon,
  Network,
  Paperclip,
  Play,
} from 'lucide-react'
import type { BuiltInRightPanelSurfaceId } from './right-panel-surfaces'

export interface BuiltInRightPanelSurfaceDefinition {
  readonly id: BuiltInRightPanelSurfaceId
  readonly title: string
  readonly description: string
  readonly icon: LucideIcon
  /** The Shortcut registry command that toggles this surface like its rail icon. */
  readonly command: ShortcutCommand
  readonly group: 'Workspace' | 'Session' | null
}

/**
 * Why the Session Tree and Resources cannot apply yet. The rail says it on a disabled icon, and a
 * panel a Session switch opened anyway says it in place (#547).
 */
export const RIGHT_PANEL_NEEDS_FIRST_MESSAGE = 'Available after the first message'
/** Why the Hive panel cannot apply, on the rail and in the panel itself (#547). */
export const RIGHT_PANEL_NEEDS_A_HIVE = 'Only for Sessions in a Hive'

/** Built-in Right panel surfaces in their default Panel rail order (ADR 0043). */
export const BUILT_IN_RIGHT_PANEL_SURFACES = [
  {
    id: 'all-panels',
    title: 'All panels',
    description: 'Every panel you can open here, with its shortcut',
    icon: LayoutGrid,
    command: 'rightPanel.allPanels',
    group: null,
  },
  {
    id: 'changes',
    title: 'Changes',
    description: 'Review the working tree diff',
    icon: GitCompare,
    command: 'diff.toggle',
    group: 'Workspace',
  },
  {
    id: 'project-actions',
    title: 'Project Actions',
    description: 'Run, stop and inspect project actions',
    icon: Play,
    command: 'rightPanel.projectActions',
    group: 'Workspace',
  },
  {
    id: 'scheduled-tasks',
    title: 'Scheduled',
    description: "This project's Heartbeats and Launch schedules",
    icon: CalendarClock,
    command: 'rightPanel.scheduledTasks',
    group: 'Workspace',
  },
  {
    id: 'browser',
    title: 'Browser',
    description: 'Preview pages in the session browser',
    icon: Globe2,
    command: 'preview.toggle',
    group: 'Workspace',
  },
  {
    id: 'files',
    title: 'Files',
    description: 'Browse and edit workspace files',
    icon: FolderTree,
    command: 'rightPanel.files',
    group: 'Workspace',
  },
  {
    id: 'session-tree',
    title: 'Session Tree',
    description: 'Inspect branches and session history',
    icon: Network,
    command: 'sessionTree.toggle',
    group: 'Session',
  },
  {
    id: 'resources',
    title: 'Resources',
    description: 'Sources and outputs captured in this session',
    icon: Paperclip,
    command: 'rightPanel.resources',
    group: 'Session',
  },
  {
    id: 'linked-items',
    title: 'Linked items',
    description: 'Pull requests linked to this session',
    icon: Link,
    command: 'rightPanel.linkedItems',
    group: 'Session',
  },
  {
    id: 'hive',
    title: 'Hive',
    description: 'Move across the Sessions of this Hive',
    icon: ChessQueen,
    command: 'rightPanel.hive',
    group: 'Session',
  },
] as const satisfies readonly BuiltInRightPanelSurfaceDefinition[]

/**
 * Surfaces that act on a project, so a Chat does not offer them anywhere: not on the rail, in All
 * panels, by shortcut or in the command palette (ADR 0076).
 */
const PROJECT_ONLY_SURFACES: ReadonlySet<string> = new Set(['changes', 'project-actions'])

/** Whether a Session offers a Right panel surface: a Chat offers every one but the project's. */
export function rightPanelSurfaceOffered(id: string, context: { readonly chat: boolean }) {
  return !context.chat || !PROJECT_ONLY_SURFACES.has(id)
}

export function builtInRightPanelSurface(id: BuiltInRightPanelSurfaceId) {
  const surface = BUILT_IN_RIGHT_PANEL_SURFACES.find((candidate) => candidate.id === id)
  if (surface === undefined) throw new Error(`Unknown Right panel surface: ${id}`)
  return surface
}
