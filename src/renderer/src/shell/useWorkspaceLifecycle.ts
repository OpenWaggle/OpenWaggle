import { SessionId } from '@shared/types/brand'
import type {
  ExtensionPanelShortcutBindings,
  ShortcutCommand,
  ShortcutRules,
} from '@shared/types/shortcuts'
import { useQuery } from '@tanstack/react-query'
import { useNavigate } from '@tanstack/react-router'
import { useEffect, useMemo } from 'react'
import { useChat } from '@/features/chat/hooks'
import { focusPendingRequest } from '@/features/chat/lib'
import { useDiffRouteNavigation } from '@/features/diff-panel/hooks'
import { useGit, useGitRefresh } from '@/features/git/hooks'
import { useProjectActions, useRunProjectAction } from '@/features/project-actions'
import {
  useSessionHiveInvalidation,
  useSessionResourceInvalidation,
} from '@/features/session-summary'
import { usePopOutSession } from '@/features/session-pop-out'
import { copySessionLink } from '@/features/sessions/commands'
import {
  useOpenProjectPath,
  useSessionProjectPath,
  useSessionStatusMonitor,
  useSessions,
  useViewedSessionId,
} from '@/features/sessions/hooks'
import { useSyntaxThemeCatalogStore } from '@/features/settings'
import { usePreferencesStore } from '@/features/settings/state'
import { usePinnedSessionShortcuts, useSidebarSearchShortcut } from '@/features/sidebar/hooks'
import { terminalOwnerContext, useTerminalCommands } from '@/features/terminal'
import { extensionContributionsQueryOptions } from '@/queries/extensions'
import {
  hasRightPanelController,
  isExtensionRightPanelSurfaceId,
  type RightPanelSurfaceId,
  toggleRightPanelSurface,
} from '@/shared/lib/right-panel-surfaces'
import { useUIStore } from '@/shell/ui-store'
import { railExtensionPanels } from './right-panel/right-panel-extension-panels'
import {
  rightPanelCloseIsActive,
  rightPanelShortcutHandlers,
  toggleOnChatPage,
} from './right-panel/right-panel-shortcut-handlers'
import type { ExtensionPanelShortcut } from './unified-shortcut-resolver'
import { useSessionHostRefresh } from './useSessionHostRefresh'
import { useSharedDefaultModelRefresh } from './useSharedDefaultModelRefresh'
import {
  type BuiltInShortcutHandlers,
  useUnifiedShortcutCapture,
} from './useUnifiedShortcutCapture'
import {
  focusWorkspacePreviewAddress,
  refreshWorkspacePreview,
  toggleWorkspacePreview,
  zoomWorkspacePreview,
} from './workspace-panel-actions'

type PreviewShortcutHandlers = Pick<
  BuiltInShortcutHandlers,
  | 'preview.toggle'
  | 'preview.refresh'
  | 'preview.focusUrl'
  | 'preview.zoomIn'
  | 'preview.zoomOut'
  | 'preview.resetZoom'
>

/**
 * Routes a surface shortcut through the Right panel controller (ADR 0043). Until the shell
 * registers one, the legacy panel toggle keeps the shortcut working.
 */
function toggleSurfaceOr(id: RightPanelSurfaceId, legacyToggle: () => void) {
  return () => {
    if (hasRightPanelController()) toggleRightPanelSurface(id)
    else legacyToggle()
  }
}

/** Only bindings of panels that can be shown now take part; any other key passes through. */
function availableExtensionPanelShortcuts(
  bindings: ExtensionPanelShortcutBindings,
  available: ReadonlySet<string>,
) {
  const result: readonly ExtensionPanelShortcut[] = Object.entries(bindings).flatMap(
    ([surfaceId, shortcut]) =>
      isExtensionRightPanelSurfaceId(surfaceId) && available.has(surfaceId)
        ? [{ surfaceId, shortcut }]
        : [],
  )
  return result
}

/** Extension panel shortcuts are live exactly when the Panel rail offers the panel here. */
function useAvailableExtensionPanelShortcuts(projectPath: string | null, sessionId: string | null) {
  const bindings = usePreferencesStore((s) => s.settings.extensionPanelShortcutBindings)
  // The same paths the Panel rail asks about (useRightPanelModel), so both agree on availability.
  const workingPath = useGit().workingPath ?? projectPath
  const projectPaths = workingPath ? [workingPath] : []
  const { data: registry = null } = useQuery(
    extensionContributionsQueryOptions(projectPaths, { sessionId }),
  )
  const available = railExtensionPanels(registry, projectPaths)
    .filter((panel) => panel.status.kind === 'available')
    .map((panel) => panel.id)
  const availableKey = available.join('\n')
  // A stable list keeps the capture effect from re-sending the browser preview bindings.
  return useMemo(
    () => availableExtensionPanelShortcuts(bindings, new Set(availableKey.split('\n'))),
    [availableKey, bindings],
  )
}

const SESSION_COMMANDS: ReadonlySet<ShortcutCommand> = new Set([
  'session.copyLink',
  'session.popOut',
])

/**
 * Without a shown Session there is no link to copy and nothing to pop out, so those rules are left
 * out: the chord then reaches the focused field, including a page in the browser preview, which
 * only claims the chords these rules register. A stable list keeps the preview bindings from being
 * re-sent.
 */
function useActiveShortcutRules(shortcutRules: ShortcutRules, viewedSessionId: string | null) {
  const hasViewedSession = viewedSessionId !== null
  return useMemo(
    () =>
      hasViewedSession
        ? shortcutRules
        : shortcutRules.filter((rule) => !SESSION_COMMANDS.has(rule.command)),
    [hasViewedSession, shortcutRules],
  )
}

/** Copy session link and Pop out act on the shown Session; without one their rules are left out. */
function sessionShortcutHandlers(
  viewedSessionId: string | null,
  popOut: (sessionId: SessionId) => Promise<void>,
) {
  return {
    'session.copyLink': () => {
      if (viewedSessionId) copySessionLink(viewedSessionId)
    },
    // The main window never shows the popped-out Session, so here the command pops out.
    'session.popOut': () => {
      if (viewedSessionId) void popOut(SessionId(viewedSessionId))
    },
  }
}

function previewShortcutHandlers(
  ownerKey: string,
  showToast: (message: string, type: 'error') => void,
) {
  const run = (action: () => Promise<boolean>, fallback: string) => {
    void action().catch((error: unknown) => {
      showToast(error instanceof Error ? error.message : fallback, 'error')
    })
  }
  const handlers: PreviewShortcutHandlers = {
    'preview.toggle': toggleSurfaceOr('browser', () => void toggleWorkspacePreview(ownerKey)),
    'preview.refresh': () =>
      run(() => refreshWorkspacePreview(ownerKey), 'Preview could not reload.'),
    'preview.focusUrl': () => {
      if (!focusWorkspacePreviewAddress(ownerKey)) {
        showToast('Open a browser preview first.', 'error')
      }
    },
    'preview.zoomIn': () =>
      run(() => zoomWorkspacePreview(ownerKey, 'in'), 'Preview could not zoom in.'),
    'preview.zoomOut': () =>
      run(() => zoomWorkspacePreview(ownerKey, 'out'), 'Preview could not zoom out.'),
    'preview.resetZoom': () =>
      run(() => zoomWorkspacePreview(ownerKey, 'reset'), 'Preview zoom could not reset.'),
  }
  return handlers
}

export function useWorkspaceLifecycle() {
  useSessionResourceInvalidation()
  useSessionHiveInvalidation()
  const projectPath = useOpenProjectPath()
  const {
    activeSessionId,
    activeSession,
    startDraftSession,
    loadSessions: loadChatSessions,
    refreshSession,
    updateSessionTitle,
  } = useChat()
  const {
    loadSessions: loadSessionTrees,
    refreshCatalogSessions,
    refreshSessionTree,
  } = useSessions()
  const {
    refreshStatus: refreshGitStatus,
    refreshBranches: refreshGitBranches,
    workingPath,
    repositoryPath,
  } = useGit()

  const navigate = useNavigate()
  const toggleSidebar = useUIStore((s) => s.toggleSidebar)
  const openCommandSurface = useUIStore((s) => s.openCommandSurface)
  const closeCommandSurface = useUIStore((s) => s.closeCommandSurface)
  const openNewSessionModal = useUIStore((s) => s.openNewSessionModal)
  const commandSurface = useUIStore((s) => s.commandSurface)
  const showToast = useUIStore((s) => s.showToast)
  const shortcutRules = usePreferencesStore((s) => s.settings.shortcutRules)
  const loadSyntaxResources = useSyntaxThemeCatalogStore((state) => state.load)
  const { toggleDiff, toggleSessionTree } = useDiffRouteNavigation()
  const viewedSessionId = useViewedSessionId()
  const popOut = usePopOutSession()
  const activeShortcutRules = useActiveShortcutRules(shortcutRules, viewedSessionId)
  function startDraftSessionRoute(draftProjectPath: string | null) {
    closeCommandSurface()
    startDraftSession(draftProjectPath)
    void navigate({ to: '/' })
  }

  useSessionHostRefresh({
    activeSessionId,
    loadChatSessions,
    loadSessionTrees,
    refreshCatalogSessions,
    refreshSession,
    refreshSessionTree,
    updateSessionTitle,
  })

  useEffect(() => {
    void loadChatSessions()
    void loadSessionTrees()
  }, [loadChatSessions, loadSessionTrees])

  useEffect(() => {
    // Status follows the active session's working tree; the branch list is
    // repository-level (ADR 0018).
    void refreshGitStatus(workingPath)
    void refreshGitBranches(repositoryPath)
  }, [workingPath, repositoryPath, refreshGitStatus, refreshGitBranches])

  useEffect(() => {
    void loadSyntaxResources(workingPath)
  }, [loadSyntaxResources, workingPath])
  useGitRefresh({ workingPath, repositoryPath, refreshGitStatus, refreshGitBranches })
  useSharedDefaultModelRefresh(activeSessionId === null)

  useEffect(() => {
    // With no Session there is no tree to read. The chat route clears the view itself, and the
    // chat store's Session is still null on the first commit after a reload, while the route
    // already reads the routed one (#547).
    if (!activeSessionId) return
    void refreshSessionTree(SessionId(String(activeSessionId)))
  }, [activeSessionId, refreshSessionTree])

  useSessionStatusMonitor()
  usePinnedSessionShortcuts()
  useSidebarSearchShortcut()

  const terminalCommands = useTerminalCommands()
  const terminalOwner = terminalOwnerContext(activeSession ?? null, projectPath ?? null)
  const actionProjectPath = useSessionProjectPath()
  const projectActions = useProjectActions(actionProjectPath).data ?? []
  const runProjectAction = useRunProjectAction(actionProjectPath)
  const extensionPanels = useAvailableExtensionPanelShortcuts(
    projectPath ?? null,
    activeSessionId ? String(activeSessionId) : null,
  )
  useUnifiedShortcutCapture({
    actions: projectActions,
    builtInRules: activeShortcutRules,
    extensionPanels,
    handlers: {
      'commandPalette.toggle': () =>
        commandSurface === 'commands' ? closeCommandSurface() : openCommandSurface('commands'),
      'filePicker.toggle': () =>
        commandSurface === 'files' ? closeCommandSurface() : openCommandSurface('files'),
      'chat.new': openNewSessionModal,
      // A draft with no project is a new Chat (ADR 0076).
      'chats.new': () => startDraftSessionRoute(null),
      'terminal.toggle': terminalCommands.toggleTerminal,
      'terminal.new': terminalCommands.newTerminal,
      'terminal.split': terminalCommands.splitTerminal,
      'terminal.splitVertical': terminalCommands.splitTerminalVertical,
      'terminal.close': () => void terminalCommands.closeActiveTerminal(),
      ...rightPanelShortcutHandlers({
        ownerKey: terminalOwner.ownerKey,
        newSideTerminal: terminalCommands.newSideTerminal,
        showToast,
      }),
      'sidebar.toggle': toggleSidebar,
      'diff.toggle': toggleSurfaceOr('changes', toggleDiff),
      ...previewShortcutHandlers(terminalOwner.ownerKey, showToast),
      'sessionTree.toggle': toggleSurfaceOr('session-tree', toggleSessionTree),
      'request.focus': focusPendingRequest,
      ...sessionShortcutHandlers(viewedSessionId, popOut),
    },
    onRunProjectAction: (action) => void runProjectAction(action),
    onToggleExtensionPanel: (id) => toggleOnChatPage(id, showToast),
    shouldHandleBuiltIn: (command) =>
      command !== 'rightPanel.close' || rightPanelCloseIsActive(terminalOwner.ownerKey),
    terminalOpen: terminalCommands.panelOpen,
  })
}
