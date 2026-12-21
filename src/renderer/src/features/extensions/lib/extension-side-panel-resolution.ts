import { OPENWAGGLE_EXTENSION } from '@shared/constants/extensions'
import type {
  ExtensionContributionRegistryEntry,
  ExtensionContributionRegistryView,
  ExtensionContributionRuntime,
  ExtensionExecutionPlacement,
} from '@shared/types/extensions'
import { isBlockedExtensionEntry } from './extension-entry-eligibility'

export interface ExtensionSidePanelTarget {
  readonly extensionId: string
  readonly sidePanelId: string
  readonly packagePath?: string
  readonly contentHash?: string
}

export interface ResolvedExtensionSidePanelContribution {
  readonly entry: ExtensionContributionRegistryEntry
  readonly runtime: ExtensionContributionRuntime
  readonly execution: ExtensionExecutionPlacement
  readonly entryPath: string
}

export type ExtensionSidePanelResolution =
  | {
      readonly status: 'available'
      readonly contribution: ResolvedExtensionSidePanelContribution
    }
  | {
      readonly status: 'not-found'
      readonly title: string
      readonly message: string
    }
  | {
      readonly status: 'blocked'
      readonly title: string
      readonly message: string
    }
  | {
      readonly status: 'invalid'
      readonly title: string
      readonly message: string
    }

const SIDE_PANEL_FAMILY = OPENWAGGLE_EXTENSION.CONTRIBUTION_FAMILY.SIDE_PANELS

function normalizeSidePanelId(sidePanelId: string) {
  return sidePanelId.trim()
}

function sidePanelEntriesForTarget(
  registry: ExtensionContributionRegistryView,
  target: {
    readonly extensionId: string
    readonly packagePath?: string
    readonly contentHash?: string
  },
) {
  return registry.entries.filter(
    (entry) =>
      entry.family === SIDE_PANEL_FAMILY &&
      entry.extensionId === target.extensionId &&
      (target.packagePath === undefined || entry.packagePath === target.packagePath) &&
      (target.contentHash === undefined || entry.contentHash === target.contentHash),
  )
}

export function resolveExtensionSidePanelContribution({
  registry,
  target,
  requestedProjectPaths,
}: {
  readonly registry: ExtensionContributionRegistryView
  readonly target: ExtensionSidePanelTarget
  readonly requestedProjectPaths: readonly string[]
}) {
  const extensionId = target.extensionId.trim()
  const sidePanelId = normalizeSidePanelId(target.sidePanelId)
  const packagePath = target.packagePath?.trim()
  const contentHash = target.contentHash?.trim()

  if (extensionId.length === 0 || sidePanelId.length === 0) {
    return {
      status: 'invalid',
      title: 'Invalid extension side panel',
      message:
        'Extension side panel URLs must include both an extension id and a side panel contribution id.',
    } satisfies ExtensionSidePanelResolution
  }

  const extensionSidePanelEntries = sidePanelEntriesForTarget(registry, {
    extensionId,
    ...(packagePath ? { packagePath } : {}),
    ...(contentHash ? { contentHash } : {}),
  })
  if (extensionSidePanelEntries.length === 0) {
    return {
      status: 'not-found',
      title: 'Extension side panel not available',
      message:
        'No registered side panel contributions match this extension in the active extension registry.',
    } satisfies ExtensionSidePanelResolution
  }

  const candidates = extensionSidePanelEntries.filter(
    (candidate) => candidate.contributionId === sidePanelId,
  )
  // A target named by its ids alone (a Session switch, #547) opens the package that can run here,
  // as the Panel rail would; otherwise the first, which says why it cannot.
  const entry =
    candidates.find(
      (candidate) =>
        !isBlockedExtensionEntry(candidate, requestedProjectPaths) &&
        candidate.runtime !== undefined &&
        candidate.execution !== undefined &&
        candidate.entryPath !== undefined,
    ) ?? candidates[0]
  if (!entry) {
    return {
      status: 'not-found',
      title: 'Side panel contribution not available',
      message:
        'The requested side panel id is not registered for this extension in the active extension registry.',
    } satisfies ExtensionSidePanelResolution
  }

  if (isBlockedExtensionEntry(entry, requestedProjectPaths)) {
    return {
      status: 'blocked',
      title: 'Extension side panel blocked',
      message:
        'This side panel is turned off, cannot run, needs an update for this version of OpenWaggle, or is outside the active project scope.',
    } satisfies ExtensionSidePanelResolution
  }

  if (!entry.runtime || !entry.execution || !entry.entryPath) {
    return {
      status: 'invalid',
      title: 'Side panel contribution incomplete',
      message:
        'The side panel contribution is missing its renderer runtime, execution placement, or entry path.',
    } satisfies ExtensionSidePanelResolution
  }

  return {
    status: 'available',
    contribution: {
      entry,
      runtime: entry.runtime,
      execution: entry.execution,
      entryPath: entry.entryPath,
    },
  } satisfies ExtensionSidePanelResolution
}
