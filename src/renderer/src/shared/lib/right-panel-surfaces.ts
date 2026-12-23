/**
 * Stable identities and the command entry points for Right panel surfaces (ADR 0043).
 *
 * Features ask for a surface by id; the shell-owned Right panel controller registers the
 * implementation. Keeping the entry points here lets shortcuts, the command palette and
 * feature surfaces open panels without importing shell internals.
 */

import {
  type ExtensionRightPanelSurfaceId,
  isExtensionRightPanelSurfaceId,
} from '@shared/types/right-panel-surface-id'

export const BUILT_IN_RIGHT_PANEL_SURFACE_IDS = [
  'all-panels',
  'changes',
  'project-actions',
  'scheduled-tasks',
  'browser',
  'files',
  'session-tree',
  'resources',
  'linked-items',
  'hive',
] as const

export type BuiltInRightPanelSurfaceId = (typeof BUILT_IN_RIGHT_PANEL_SURFACE_IDS)[number]

export {
  type ExtensionRightPanelSurfaceId,
  extensionRightPanelSurfaceId,
  isExtensionRightPanelSurfaceId,
  parseExtensionRightPanelSurfaceId,
} from '@shared/types/right-panel-surface-id'

export type RightPanelSurfaceId = BuiltInRightPanelSurfaceId | ExtensionRightPanelSurfaceId

export function isBuiltInRightPanelSurfaceId(id: string): id is BuiltInRightPanelSurfaceId {
  return BUILT_IN_RIGHT_PANEL_SURFACE_IDS.some((surfaceId) => surfaceId === id)
}

export function isRightPanelSurfaceId(id: string): id is RightPanelSurfaceId {
  return isBuiltInRightPanelSurfaceId(id) || isExtensionRightPanelSurfaceId(id)
}

export interface RightPanelController {
  /** Shows the surface, or closes the Right panel when that surface is already shown. */
  readonly toggleSurface: (id: RightPanelSurfaceId) => void
  /** Shows the surface and never closes the Right panel. */
  readonly showSurface: (id: RightPanelSurfaceId) => void
  /**
   * Shows the Hive panel with only the open Session's Running Workers (#639): the header's
   * `n Workers running`. Every other way to the Hive panel shows the whole Hive.
   */
  readonly showRunningWorkers: () => void
  /** Shows the Right panel on its remembered surface, or closes it when open. */
  readonly togglePanel: () => void
  readonly closePanel: () => void
  /**
   * A window with no Terminal of its own, the Session pop-out, takes the Terminal toggle here and
   * gives its Session back with the Terminal open. The main window leaves it out and toggles its
   * own (`useTerminalCommands`).
   */
  readonly toggleTerminal?: () => void
  /**
   * Shows the Change request inspector on a request of the routed Session; false when the route
   * has no Session to show it in. The pop-out leaves it out.
   */
  readonly showChangeRequest?: (url: string) => boolean
}

let controller: RightPanelController | null = null

/** The shell registers the live controller while a chat route is mounted. */
export function registerRightPanelController(next: RightPanelController) {
  controller = next
  return () => {
    if (controller === next) controller = null
  }
}

/** False until the shell registers a controller, so callers can keep a legacy fallback. */
export function hasRightPanelController() {
  return controller !== null
}

export function toggleRightPanelSurface(id: RightPanelSurfaceId) {
  controller?.toggleSurface(id)
}

export function showRightPanelSurface(id: RightPanelSurfaceId) {
  controller?.showSurface(id)
}

export function showRunningWorkers() {
  controller?.showRunningWorkers()
}

export function toggleRightPanel() {
  controller?.togglePanel()
}

export function closeRightPanel() {
  controller?.closePanel()
}

/** Opens the request in the inspector; false when no Right panel here can show it. */
export function showChangeRequestInspector(url: string) {
  return controller?.showChangeRequest?.(url) ?? false
}

/** Hands the Terminal toggle to a window with no Terminal of its own; false when this one has. */
export function toggleTerminalElsewhere() {
  const toggleTerminal = controller?.toggleTerminal
  if (toggleTerminal === undefined) return false
  toggleTerminal()
  return true
}
