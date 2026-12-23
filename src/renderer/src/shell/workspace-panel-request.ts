import { terminalSidePanelLayoutKey, useTerminalStore } from '@/features/terminal'
import { useWorkspacePanelStore, type WorkspacePanelSurface } from './workspace-panel-store'

/** Surfaces that need no Terminal tab or Browser tab to be shown. */
const ALWAYS_AVAILABLE_SURFACES: ReadonlySet<NonNullable<WorkspacePanelSurface>['kind']> = new Set<
  NonNullable<WorkspacePanelSurface>['kind']
>(['action', 'project-actions', 'scheduled-tasks', 'all-panels', 'linked-items'])

function hasOpenTerminalGroup(
  group: { readonly panelOpen: boolean; readonly tabs: readonly unknown[] } | undefined,
) {
  return group?.panelOpen === true && group.tabs.length > 0
}

function resolveActiveSurface(
  requested: WorkspacePanelSurface,
  available: {
    readonly browserTabs: readonly { readonly id: string }[]
    readonly hasTerminal: boolean
  },
) {
  if (requested !== null && ALWAYS_AVAILABLE_SURFACES.has(requested.kind)) {
    const surface: WorkspacePanelSurface = requested
    return surface
  }
  if (requested?.kind === 'terminal' && available.hasTerminal) {
    const surface: WorkspacePanelSurface = requested
    return surface
  }
  if (
    requested?.kind === 'browser' &&
    available.browserTabs.some((tab) => tab.id === requested.previewId)
  ) {
    const surface: WorkspacePanelSurface = requested
    return surface
  }
  if (available.hasTerminal) {
    const surface: WorkspacePanelSurface = { kind: 'terminal' }
    return surface
  }
  const browser = available.browserTabs[available.browserTabs.length - 1]
  const surface: WorkspacePanelSurface =
    browser === undefined ? null : { kind: 'browser', previewId: browser.id }
  return surface
}

/** The workspace surface an owner's panel asks to show, or null while its panel is hidden. */
export function useWorkspacePanelRequest(ownerKey: string) {
  const sidePanelKey = terminalSidePanelLayoutKey(ownerKey)
  const hasTerminal = useTerminalStore((state) => hasOpenTerminalGroup(state.groups[sidePanelKey]))
  const panelGroup = useWorkspacePanelStore((state) => state.groups[ownerKey])
  const browserTabs = panelGroup?.browserTabs ?? []
  const requestedSurface = panelGroup?.panelOpen
    ? resolveActiveSurface(panelGroup.activeSurface, { browserTabs, hasTerminal })
    : null
  return { browserTabs, hasTerminal, panelGroup, requestedSurface, sidePanelKey }
}
