import type { RightSidebarPanel } from '@/shell'
import {
  type ChatExtensionSidePanelTarget,
  type ChatRouteSearch,
  changeRequestUrlFromSearch,
  extensionSidePanelTargetFromSearch,
  resourceBrowserTargetFromSearch,
} from './-route-search'

interface ResolveRightSidebarPanelInput {
  readonly changeRequestOpen?: boolean
  readonly diffOpen: boolean
  readonly fileOpen?: boolean
  readonly extensionSidePanel: ChatExtensionSidePanelTarget | null
  readonly lastPanel: RightSidebarPanel
  readonly resourcesOpen?: boolean
  readonly sessionTreeOpen: boolean
  readonly hiveOpen: boolean
}

interface ChatRightSidebarSelection {
  readonly changeRequestUrl?: string | null
  readonly diffOpen: boolean
  readonly extensionSidePanel: ChatExtensionSidePanelTarget | null
  readonly resourcesTarget: unknown
  readonly sessionTreeOpen: boolean
  readonly hiveOpen: boolean
  readonly workspaceFile: unknown
}

export function resolveRightSidebarPanel(input: ResolveRightSidebarPanelInput) {
  if (input.changeRequestOpen) {
    const panel: RightSidebarPanel = 'change-request'
    return panel
  }
  if (input.fileOpen) {
    const panel: RightSidebarPanel = 'file'
    return panel
  }
  if (input.resourcesOpen) {
    const panel: RightSidebarPanel = 'resources'
    return panel
  }
  if (input.sessionTreeOpen) {
    const panel: RightSidebarPanel = 'session-tree'
    return panel
  }
  if (input.hiveOpen) {
    const panel: RightSidebarPanel = 'hive'
    return panel
  }

  if (input.extensionSidePanel) {
    const panel: RightSidebarPanel = {
      kind: 'extension-side-panel',
      extensionId: input.extensionSidePanel.extensionId,
      sidePanelId: input.extensionSidePanel.sidePanelId,
      ...(input.extensionSidePanel.packagePath
        ? { packagePath: input.extensionSidePanel.packagePath }
        : {}),
      ...(input.extensionSidePanel.contentHash
        ? { contentHash: input.extensionSidePanel.contentHash }
        : {}),
    }
    return panel
  }

  if (input.diffOpen) {
    const panel: RightSidebarPanel = 'diff'
    return panel
  }

  return input.lastPanel
}

export function resolveChatRightSidebarPanel(
  state: ChatRightSidebarSelection,
  lastPanel: RightSidebarPanel,
) {
  return resolveRightSidebarPanel({
    changeRequestOpen: state.changeRequestUrl !== null && state.changeRequestUrl !== undefined,
    diffOpen: state.diffOpen,
    fileOpen: state.workspaceFile !== null,
    extensionSidePanel: state.extensionSidePanel,
    lastPanel,
    resourcesOpen: state.resourcesTarget !== null,
    sessionTreeOpen: state.sessionTreeOpen,
    hiveOpen: state.hiveOpen,
  })
}

export function isExtensionRightSidebarPanel(
  panel: RightSidebarPanel,
): panel is Extract<RightSidebarPanel, { readonly kind: 'extension-side-panel' }> {
  return typeof panel === 'object' && panel.kind === 'extension-side-panel'
}

/**
 * The right sidebar state a chat route shows for its search: the Session route and the new-Session
 * route read it the same way. `-route-panel-request-agreement.unit.test.ts` pins that the panel
 * request the chat route surface derives from it is the one `RightSidebarClaimProvider` derives
 * from the same search. It lives here, not in `-route-search.ts`, which the entry loads for
 * `validateSearch`, so it stays in the lazy route views' chunk.
 */
export function chatRightSidebarFromSearch(search: ChatRouteSearch, sessionId: string | null) {
  return {
    changeRequestUrl: changeRequestUrlFromSearch(search, sessionId),
    diffOpen: search.panel === 'diff' || (search.diff === 1 && search.panel === undefined),
    extensionSidePanel: extensionSidePanelTargetFromSearch(search),
    resourcesTarget: resourceBrowserTargetFromSearch(search),
    sessionTreeOpen: search.panel === 'session-tree',
    hiveOpen: search.panel === 'hive',
    // Files without a path is the navigator on its own (ADR 0043).
    workspaceFile:
      search.panel === 'file'
        ? {
            path: search.filePath ?? '',
            line: search.fileLine ?? null,
            root: search.fileRoot ?? null,
          }
        : null,
  }
}
