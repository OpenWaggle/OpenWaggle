import { chatFolderOf } from '@shared/domain/chat-session'
import type { ExtensionContributionIconView } from '@shared/types/extensions'
import type { LucideIcon } from 'lucide-react'
import { useChat } from '@/features/chat/hooks'
import { composerProjectPath, useChatStore } from '@/features/chat/state'
import { useExtensionSidePanelContributions } from '@/features/extensions'
import { useGit } from '@/features/git/hooks'
import { useHasActiveProjectActionRun } from '@/features/project-actions'
import { useScheduledTasksPanelNeedsAttention } from '@/features/scheduled-tasks'
import { useProject, useSessionProjectPath } from '@/features/sessions/hooks'
import { rightPanelSurfaceShortcut } from '@/features/settings'
import { usePreferencesStore } from '@/features/settings/state'
import { terminalOwnerContext } from '@/features/terminal'
import { hiveTreeNeedsYou, useSessionHiveTreeQuery } from '@/queries/session-hive-tree'
import {
  BUILT_IN_RIGHT_PANEL_SURFACES,
  rightPanelSurfaceOffered,
  RIGHT_PANEL_NEEDS_A_HIVE,
  RIGHT_PANEL_NEEDS_FIRST_MESSAGE,
} from '@/shared/lib/right-panel-catalog'
import type { RightPanelSurfaceId } from '@/shared/lib/right-panel-surfaces'
import { useActiveSessionRunningWorkerCount } from '../active-session-running-workers'
import { useRightSidebarClaim } from '../RightSidebarClaim'
import { useWorkspacePanelStore } from '../workspace-panel-store'
import {
  installedExtensionPanelIds,
  type RailExtensionPanel,
  railExtensionPanels,
} from './right-panel-extension-panels'
import { visibleRailOrder } from './right-panel-rail-order'
import { useRightPanelRailStore } from './right-panel-rail-store'
import { type RightPanelShownSurface, resolveShownSurface } from './right-panel-shown-surface'
import { useScheduledTasksPanelScope } from './scheduled-tasks-panel-scope'
import { useSessionHiveMembership } from './session-in-hive'

const NEEDS_PROJECT = 'Open a project first'

/**
 * Whether anything in the active Session's Hive needs you (ADR 0059): a parked approval or
 * question, the Queen's included, or a Worker no agent will pick up. Nothing else lights the dot.
 *
 * Only queried while the Session is in a Hive, so an ordinary chat adds no reads.
 */
function useHiveAttention(sessionId: string | null, enabled: boolean) {
  const query = useSessionHiveTreeQuery(sessionId, enabled)
  // The Host counts the whole Hive, so Workers past the first page still light the dot.
  return enabled && hiveTreeNeedsYou(query.data?.pages)
}

export type RightPanelSurfaceGlyph =
  | { readonly kind: 'lucide'; readonly icon: LucideIcon }
  | { readonly kind: 'extension'; readonly icon?: ExtensionContributionIconView }

/** One entry in the Panel rail, All panels and the command palette. */
export interface RightPanelSurfaceEntry {
  readonly id: RightPanelSurfaceId
  readonly title: string
  readonly description: string
  readonly glyph: RightPanelSurfaceGlyph
  readonly group: 'Workspace' | 'Session' | 'Extensions' | null
  readonly shortcutLabel: string | null
  /** Why the surface cannot open here; null when it can. */
  readonly disabledReason: string | null
  /** Short marker shown beside an extension panel that cannot run yet. */
  readonly needsLabel: string | null
  readonly extension: RailExtensionPanel | null
  readonly pinned: boolean
  readonly isNew: boolean
  readonly running: boolean
  /** A Worker in this Hive needs the user; the rail shows it as a Hive attention dot (ADR 0051). */
  readonly attention: boolean
}

export interface RightPanelModel {
  readonly ownerKey: string
  readonly sessionKey: string | null
  readonly projectPath: string | null
  /**
   * The open Chat's folder, where Files opens; a Chat offers no project surfaces (ADR 0076). Null
   * for a Session in a project.
   */
  readonly chatFolder: string | null
  /** A Chat, or a draft with no project, which is a new Chat: no project surfaces or wording. */
  readonly chat: boolean
  readonly shown: RightPanelShownSurface
  /** Every surface: built-ins in catalog order, then extension panels in install order. */
  readonly surfaces: readonly RightPanelSurfaceEntry[]
  /** Surfaces on the rail right now, in the user's order (All panels excluded). */
  readonly railSurfaces: readonly RightPanelSurfaceEntry[]
  /** Every surface id the rail may show in this context. */
  readonly knownRailIds: readonly RightPanelSurfaceId[]
  /** Every surface with a rail slot, including those that cannot run or are hidden here. */
  readonly listedRailIds: readonly RightPanelSurfaceId[]
  /** The extension registry answered or failed; either way there is nothing more to wait for. */
  readonly extensionRegistrySettled: boolean
  readonly extensionPanels: readonly RailExtensionPanel[]
  readonly extensionRegistryLoaded: boolean
}

interface BuiltInSurfaceContext {
  readonly ownerKey: string
  /** The open Session's own project, which Project Actions follow (not the preference). */
  readonly sessionProjectPath: string | null
  readonly sessionId: string | null
  readonly sessionInHive: boolean
  /** The open project, or a Chat's folder in its place (ADR 0076). */
  readonly folder: string | null
  /** The Session's project, or a Chat's folder: a Chat lists the Heartbeats into it. */
  readonly scheduledOwner: string | null
  /** Why a surface that needs a folder cannot open: a new Chat gets its folder with the first message. */
  readonly needsFolder: string
}

function builtInSurfaceContext(
  context: Omit<BuiltInSurfaceContext, 'folder' | 'scheduledOwner' | 'needsFolder'>,
  folders: {
    readonly projectPath: string | null
    readonly chatFolder: string | null
    readonly newChat: boolean
    /** The project the Scheduled surface lists, none in a Chat or a New chat draft. */
    readonly scheduledProjectPath: string | null
  },
) {
  return {
    ...context,
    folder: folders.projectPath || folders.chatFolder,
    scheduledOwner: folders.scheduledProjectPath || folders.chatFolder,
    needsFolder: folders.newChat ? RIGHT_PANEL_NEEDS_FIRST_MESSAGE : NEEDS_PROJECT,
  } satisfies BuiltInSurfaceContext
}

/** A Chat, or a draft with no project, which is a new Chat (ADR 0076). */
function chatKind(activeSessionId: unknown, projectPath: string | null, chatFolder: string | null) {
  const newChat = activeSessionId === null && !projectPath
  return { newChat, chat: newChat || chatFolder !== null }
}

function builtInDisabledReason(id: RightPanelSurfaceId, context: BuiltInSurfaceContext) {
  if (id === 'project-actions') return context.sessionProjectPath ? null : NEEDS_PROJECT
  if (id === 'scheduled-tasks') return context.scheduledOwner ? null : context.needsFolder
  if (id === 'all-panels') return context.ownerKey.length > 0 ? null : context.needsFolder
  // A Session has a tree from its first message; the panel shows its own loading state until
  // the routed Session's arrives, so the rail never reads a tree another Session left behind.
  if (id === 'session-tree' || id === 'resources') {
    return context.sessionId ? null : RIGHT_PANEL_NEEDS_FIRST_MESSAGE
  }
  if (id === 'hive') return context.sessionInHive ? null : RIGHT_PANEL_NEEDS_A_HIVE
  if (id === 'browser') return context.ownerKey.length > 0 ? null : context.needsFolder
  return context.folder ? null : context.needsFolder
}

/**
 * The open project, the composer's: none in a Chat, nor in a New chat draft while the saved project
 * still names the previous one (ADR 0076).
 */
function useOpenProjectPath() {
  const { projectPath } = useProject()
  return useChatStore((state) => composerProjectPath(state, projectPath))
}

/** The Right panel's surfaces, rail and current state for the active chat context (ADR 0043). */
export function useRightPanelModel(enabled = true) {
  const { activeSession, activeSessionId: chatActiveSessionId } = useChat()
  const projectPath = useOpenProjectPath()
  const git = useGit()
  // The git working path follows the saved project, so it has none to give a Chat.
  const workingPath = projectPath === null ? null : (git.workingPath ?? projectPath)
  const sessionId = activeSession ? String(activeSession.id) : null
  const owner = terminalOwnerContext(activeSession ?? null, projectPath)
  const { claim } = useRightSidebarClaim()
  const group = useWorkspacePanelStore((state) => state.groups[owner.ownerKey])
  const shortcutBindings = usePreferencesStore((state) => state.settings.shortcutBindings)
  const extensionPanelShortcutBindings = usePreferencesStore(
    (state) => state.settings.extensionPanelShortcutBindings,
  )
  const shortcutLabel = (id: RightPanelSurfaceId) =>
    rightPanelSurfaceShortcut({ shortcutBindings, extensionPanelShortcutBindings }, id).label
  const railOrder = useRightPanelRailStore((state) => state.order)
  const hidden = useRightPanelRailStore((state) => state.hidden)
  const acknowledged = useRightPanelRailStore((state) => state.acknowledged)
  const extensionsInitialized = useRightPanelRailStore((state) => state.extensionsInitialized)
  const sessionProjectPath = useSessionProjectPath()
  const running = useHasActiveProjectActionRun(sessionProjectPath, sessionId)
  // Unknown counts as outside a Hive here, as the rail always treated a Session it could not place.
  const sessionInHive = useSessionHiveMembership(chatActiveSessionId) === 'in-hive'
  const hiveAttention = useHiveAttention(sessionId, sessionInHive)
  // Workers below the open Session still run (ADR 0065); the header line says the same.
  const runningWorkers = useActiveSessionRunningWorkerCount()
  const hiveRunning = sessionInHive && runningWorkers > 0
  // The tasks the Scheduled surface lists, a Chat's included (ADR 0076).
  const scheduledScope = useScheduledTasksPanelScope()
  const scheduledAttention = useScheduledTasksPanelNeedsAttention(scheduledScope)
  const sidePanels = useExtensionSidePanelContributions({
    enabled,
    projectPath: workingPath,
    sessionId,
  })
  const extensionPanels = railExtensionPanels(sidePanels.registry, sidePanels.projectPaths)
  const shown = resolveShownSurface({
    claim,
    ownerKey: owner.ownerKey,
    workspaceSurface: group?.activeSurface ?? null,
    workspacePanelOpen: group?.panelOpen === true,
  })
  const chatFolder = chatFolderOf(activeSession)
  const { newChat, chat } = chatKind(chatActiveSessionId, projectPath, chatFolder)
  const context = builtInSurfaceContext(
    { ownerKey: owner.ownerKey, sessionProjectPath, sessionId, sessionInHive },
    { projectPath, chatFolder, newChat, scheduledProjectPath: scheduledScope.projectPath },
  )

  const hiddenIds = new Set(hidden)
  const acknowledgedIds = new Set(acknowledged)
  const offered = BUILT_IN_RIGHT_PANEL_SURFACES.filter((surface) =>
    rightPanelSurfaceOffered(surface.id, { chat }),
  )
  const builtIns: RightPanelSurfaceEntry[] = offered.map((surface) => ({
    id: surface.id,
    title: surface.title,
    description: surface.description,
    glyph: { kind: 'lucide', icon: surface.icon },
    group: surface.group,
    shortcutLabel: shortcutLabel(surface.id),
    disabledReason: builtInDisabledReason(surface.id, context),
    needsLabel: null,
    extension: null,
    pinned: surface.id === 'all-panels' || !hiddenIds.has(surface.id),
    isNew: false,
    running:
      (surface.id === 'project-actions' && running) || (surface.id === 'hive' && hiveRunning),
    attention:
      (surface.id === 'hive' && hiveAttention) ||
      (surface.id === 'scheduled-tasks' && scheduledAttention),
  }))
  const extensions: RightPanelSurfaceEntry[] = extensionPanels.map((panel) => ({
    id: panel.id,
    title: panel.title,
    description: panel.extensionName,
    glyph: { kind: 'extension', ...(panel.icon ? { icon: panel.icon } : {}) },
    group: 'Extensions',
    shortcutLabel: shortcutLabel(panel.id),
    disabledReason: panel.status.kind === 'available' ? null : panel.status.reason,
    needsLabel: panel.status.kind === 'available' ? null : panel.status.label,
    extension: panel,
    pinned: !hiddenIds.has(panel.id),
    isNew: extensionsInitialized && !acknowledgedIds.has(panel.id),
    running: false,
    attention: false,
  }))
  const surfaces = [...builtIns, ...extensions]
  const listed = surfaces.filter((surface) => surface.id !== 'all-panels')
  const knownRailIds = listed
    .filter((surface) => surface.needsLabel === null)
    .map((surface) => surface.id)
  // Built-ins, then every installed extension panel in install order, hidden here or not.
  const listedRailIds = [
    ...new Set([
      ...builtIns.filter((surface) => surface.id !== 'all-panels').map((surface) => surface.id),
      ...installedExtensionPanelIds(sidePanels.registry),
      ...listed.map((surface) => surface.id),
    ]),
  ]
  const order = visibleRailOrder(railOrder, knownRailIds, hidden)
  const railSurfaces = order.flatMap((id) => surfaces.find((surface) => surface.id === id) ?? [])

  const model: RightPanelModel = {
    ownerKey: owner.ownerKey,
    sessionKey: owner.ownerKey.length > 0 ? owner.ownerKey : null,
    projectPath,
    chatFolder,
    chat,
    shown,
    surfaces,
    railSurfaces,
    knownRailIds,
    listedRailIds,
    extensionPanels,
    extensionRegistryLoaded: sidePanels.registry !== null,
    extensionRegistrySettled: sidePanels.registry !== null || !sidePanels.loading,
  }
  return model
}
