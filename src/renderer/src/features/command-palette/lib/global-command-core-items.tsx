import type { SessionSummary } from '@shared/types/session'
import type { Settings } from '@shared/types/settings'
import { shortcutBindingKey } from '@shared/types/shortcuts'
import {
  Archive,
  Command,
  FileSearch,
  Files,
  FolderGit2,
  FolderOpen,
  GitFork,
  LayoutList,
  Link,
  MessageSquarePlus,
  PanelLeft,
  Settings as SettingsIcon,
} from 'lucide-react'
import { projectName } from '@/shared/lib/format'
import { SIDEBAR_PAGE_ICONS } from '@/shared/lib/sidebar-page-icons'
import {
  SIDEBAR_PAGE_IDS,
  SIDEBAR_PAGE_LABELS,
  type SidebarPageId,
} from '@/shared/lib/sidebar-pages'
import { createRendererLogger } from '@/shared/lib/logger'
import { formatShortcutBinding } from '@/shared/lib/shortcut-display'
import type { CommandPaletteItem } from '../model'
import { createTerminalCommandItems } from './global-command-terminal-items'

const logger = createRendererLogger('command-palette')

export interface CoreCommandActions {
  readonly compactSession: () => Promise<void>
  readonly copySessionLink: (sessionId: string) => void
  readonly finish: (action: () => void) => void
  readonly newSession: (path: string | null) => void
  readonly openBuiltInPanel: (panel: 'diff' | 'session-tree') => void
  readonly openCommandSurface: (surface: 'content' | 'files') => void
  readonly openFeedbackModal: () => void
  readonly openNewSessionModal: () => void
  readonly openCloneRepositoryModal: () => void
  readonly requestSessionCommand: (command: 'clone-session' | 'fork-session') => void
  readonly routeToSession: (id: string) => void
  /** Reads a Session ahead of opening it, for a highlighted Session item. */
  readonly prefetchSession: (id: string, projectPath: string | null) => void
  readonly selectProject: (mode: 'new' | 'open') => Promise<void>
  readonly setProjectPath: (path: string) => Promise<void>
  readonly toggleSidebar: () => void
  readonly toggleSessionSummary: () => void
  readonly toggleTerminal: () => void
  readonly newTerminal: () => void
  readonly newSideTerminal: () => void
  readonly splitTerminal: () => void
  readonly splitTerminalVertical: () => void
  readonly toggleSidePanelMaximized: () => void
  readonly closeActiveTerminal: () => Promise<void>
  readonly navigateTo: (target: 'settings' | SidebarPageId) => void
}

/** Whether the open Session is a Chat, whose files are in its own folder (ADR 0076). */
export interface CoreCommandWorkspace {
  readonly chat: boolean
}

const NOT_A_CHAT: CoreCommandWorkspace = { chat: false }

/** Go to file and the content search: the open project's files, or a Chat's own. */
function createFileSearchItems(
  settings: Settings,
  actions: CoreCommandActions,
  workspace: CoreCommandWorkspace,
) {
  const { chat } = workspace
  return [
    {
      id: 'go-to-file',
      label: 'Go to file',
      description: chat
        ? "Fuzzy search files in this chat's folder"
        : 'Fuzzy search files in the active project',
      icon: <Files className="size-3.5" />,
      section: chat ? 'Chat' : 'Project',
      trailing: formatShortcutBinding(settings.shortcutBindings['filePicker.toggle']),
      action: () => actions.openCommandSurface('files'),
    },
    {
      id: 'search-project-contents',
      label: chat ? 'Search chat contents' : 'Search project contents',
      description: chat
        ? "Find matching lines across this chat's files"
        : 'Find matching lines across project files',
      icon: <FileSearch className="size-3.5" />,
      section: chat ? 'Chat' : 'Project',
      action: () => actions.openCommandSurface('content'),
    },
  ] satisfies CommandPaletteItem[]
}

function createProjectItems(
  settings: Settings,
  actions: CoreCommandActions,
  workspace: CoreCommandWorkspace,
) {
  return [
    {
      id: 'new-session',
      label: 'New session',
      description: 'Choose a project or start a chat',
      icon: <MessageSquarePlus className="size-3.5" />,
      section: 'Create',
      trailing: formatShortcutBinding(settings.shortcutBindings['chat.new']),
      action: () => actions.finish(actions.openNewSessionModal),
    },
    {
      id: 'new-session-other-project',
      label: workspace.chat ? 'New session in a project' : 'New session in another project',
      description: 'Choose a project and start with an empty composer',
      icon: <FolderOpen className="size-3.5" />,
      section: 'Create',
      action: () => void actions.selectProject('new'),
    },
    ...createFileSearchItems(settings, actions, workspace),
    {
      id: 'open-project',
      label: 'Open project',
      description: 'Choose a folder and resume its latest session',
      icon: <FolderOpen className="size-3.5" />,
      section: 'Project',
      action: () => void actions.selectProject('open'),
    },
    {
      id: 'clone-repository',
      label: 'Clone a repository…',
      description: 'Clone from a connected host or a Git URL in the background',
      icon: <FolderGit2 className="size-3.5" />,
      section: 'Project',
      action: () => actions.finish(actions.openCloneRepositoryModal),
    },
  ] satisfies CommandPaletteItem[]
}

/** The shown Session, and the extension panels that can open here and so own their chords. */
export interface SessionLinkCommandContext {
  readonly sessionId: string | null
  readonly openablePanelIds: ReadonlySet<string>
}

const NO_SESSION_LINK: SessionLinkCommandContext = { sessionId: null, openablePanelIds: new Set() }

/**
 * The Copy session link chord, unless an extension panel that can open here is bound to the same
 * chord: a default yields to such a panel (`unified-shortcut-resolver`), so showing it would
 * mislead. A panel that cannot open here leaves the chord to the default.
 */
function copySessionLinkHint(settings: Settings, openablePanelIds: ReadonlySet<string>) {
  const binding = settings.shortcutBindings['session.copyLink']
  const takenByPanel =
    binding !== null &&
    Object.entries(settings.extensionPanelShortcutBindings).some(
      ([surfaceId, panel]) =>
        openablePanelIds.has(surfaceId) &&
        shortcutBindingKey(panel) === shortcutBindingKey(binding),
    )
  return formatShortcutBinding(takenByPanel ? null : binding)
}

/** Only a Session that exists has a link; a new-session draft has none yet (ADR 0056). */
function createSessionLinkItems(
  context: SessionLinkCommandContext,
  settings: Settings,
  actions: CoreCommandActions,
) {
  const { sessionId } = context
  if (sessionId === null) return [] satisfies CommandPaletteItem[]
  return [
    {
      id: 'copy-session-link',
      label: 'Copy session link',
      description: 'Reference this session from another session, the CLI, or a note',
      icon: <Link className="size-3.5" />,
      section: 'Session',
      trailing: copySessionLinkHint(settings, context.openablePanelIds),
      action: () => actions.finish(() => actions.copySessionLink(sessionId)),
    },
  ] satisfies CommandPaletteItem[]
}

function createSessionItems(actions: CoreCommandActions) {
  const item: CommandPaletteItem[] = [
    {
      id: 'compact-session',
      label: 'Compact session',
      description: 'Compact the active session context',
      icon: <Archive className="size-3.5" />,
      section: 'Session',
      action: () => {
        actions.finish(() => void actions.compactSession())
      },
    },
    {
      id: 'fork-session',
      label: 'Fork to new session',
      description: 'Choose a user message as the fork point',
      icon: <GitFork className="size-3.5" />,
      section: 'Session',
      action: () => actions.finish(() => actions.requestSessionCommand('fork-session')),
    },
    {
      id: 'clone-session',
      label: 'Clone current session',
      description: 'Copy the active path into a new session',
      icon: <MessageSquarePlus className="size-3.5" />,
      section: 'Session',
      action: () => actions.finish(() => actions.requestSessionCommand('clone-session')),
    },
  ]
  return item
}

function createViewAndOpenItems(settings: Settings, actions: CoreCommandActions) {
  const item: CommandPaletteItem[] = [
    {
      id: 'toggle-sidebar',
      label: 'Toggle sidebar',
      icon: <PanelLeft className="size-3.5" />,
      section: 'View',
      trailing: formatShortcutBinding(settings.shortcutBindings['sidebar.toggle']),
      action: () => actions.finish(actions.toggleSidebar),
    },
    {
      id: 'toggle-session-summary',
      label: 'Toggle Session Summary',
      description: 'Show or hide the active session overview',
      icon: <LayoutList className="size-3.5" />,
      section: 'View',
      action: () => actions.finish(actions.toggleSessionSummary),
    },
    ...createTerminalCommandItems(settings, actions),
    {
      id: 'settings',
      label: 'Settings',
      icon: <SettingsIcon className="size-3.5" />,
      section: 'Open',
      action: () => actions.finish(() => actions.navigateTo('settings')),
    },
    // Every Sidebar page (ADR 0093), so a page behind More is one search away.
    ...SIDEBAR_PAGE_IDS.map((page) => {
      const Icon = SIDEBAR_PAGE_ICONS[page]
      return {
        id: page,
        label: SIDEBAR_PAGE_LABELS[page],
        icon: <Icon className="size-3.5" />,
        section: 'Open',
        action: () => actions.finish(() => actions.navigateTo(page)),
      } satisfies CommandPaletteItem
    }),
    {
      id: 'feedback',
      label: 'Report an issue',
      icon: <Command className="size-3.5" />,
      section: 'Help',
      action: () => actions.finish(actions.openFeedbackModal),
    },
  ]
  return item
}

export function createCoreCommandItems(
  settings: Settings,
  actions: CoreCommandActions,
  sessionLink: SessionLinkCommandContext = NO_SESSION_LINK,
  workspace: CoreCommandWorkspace = NOT_A_CHAT,
) {
  return [
    ...createProjectItems(settings, actions, workspace),
    ...createSessionItems(actions),
    ...createSessionLinkItems(sessionLink, settings, actions),
    ...createViewAndOpenItems(settings, actions),
  ]
}

export function createRecentProjectItems(
  settings: Settings,
  sessions: readonly SessionSummary[],
  actions: CoreCommandActions,
) {
  return settings.recentProjects.map((path) => ({
    id: `project:${path}`,
    label: settings.projectDisplayNames[path] ?? projectName(path),
    description: projectName(path),
    icon: <FolderOpen className="size-3.5" />,
    section: 'Recent projects',
    action: () => {
      actions.finish(() => {
        // void-fired: a Settings IPC failure must not float (Sentry OPENWAGGLE-6).
        void actions
          .setProjectPath(path)
          .then(() => {
            const recent = sessions
              .filter((session) => session.projectPath === path)
              .sort((left, right) => right.updatedAt - left.updatedAt)[0]
            if (recent) actions.routeToSession(String(recent.id))
            else actions.newSession(path)
          })
          .catch((error: unknown) => {
            logger.warn('Failed to open the recent project', { error: String(error) })
          })
      })
    },
  }))
}
