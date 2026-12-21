import { OPENWAGGLE_EXTENSION } from '@shared/constants/extensions'
import type {
  ExtensionContributionRegistryEntry,
  ExtensionContributionRegistryView,
  ExtensionContributionRuntime,
  ExtensionExecutionPlacement,
} from '@shared/types/extensions'
import { isBlockedExtensionEntry } from './extension-entry-eligibility'

export interface ResolvedExtensionRouteContribution {
  readonly entry: ExtensionContributionRegistryEntry
  readonly runtime: ExtensionContributionRuntime
  readonly execution: ExtensionExecutionPlacement
  readonly entryPath: string
}

export type ExtensionRouteResolution =
  | {
      readonly status: 'available'
      readonly contribution: ResolvedExtensionRouteContribution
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

const ROUTE_FAMILY = OPENWAGGLE_EXTENSION.CONTRIBUTION_FAMILY.ROUTES

function normalizeRouteId(routeId: string) {
  return routeId.replace(/^\/+|\/+$/g, '')
}

function routeEntriesForExtension(
  registry: ExtensionContributionRegistryView,
  extensionId: string,
) {
  return registry.entries.filter(
    (entry) => entry.family === ROUTE_FAMILY && entry.extensionId === extensionId,
  )
}

export function resolveExtensionRouteContribution({
  registry,
  extensionId,
  routeId,
  requestedProjectPaths,
}: {
  readonly registry: ExtensionContributionRegistryView
  readonly extensionId: string
  readonly routeId: string
  readonly requestedProjectPaths: readonly string[]
}) {
  const normalizedRouteId = normalizeRouteId(routeId)

  if (extensionId.trim().length === 0 || normalizedRouteId.length === 0) {
    return {
      status: 'invalid',
      title: 'Invalid extension route',
      message:
        'Extension route URLs must include both an extension id and a route contribution id.',
    } satisfies ExtensionRouteResolution
  }

  const extensionRouteEntries = routeEntriesForExtension(registry, extensionId)
  if (extensionRouteEntries.length === 0) {
    return {
      status: 'not-found',
      title: 'Extension route not available',
      message:
        'No registered route contributions match this extension in the active extension registry.',
    } satisfies ExtensionRouteResolution
  }

  const entry = extensionRouteEntries.find(
    (candidate) => candidate.contributionId === normalizedRouteId,
  )
  if (!entry) {
    return {
      status: 'not-found',
      title: 'Route contribution not available',
      message:
        'The requested route id is not registered for this extension in the active extension registry.',
    } satisfies ExtensionRouteResolution
  }

  if (isBlockedExtensionEntry(entry, requestedProjectPaths)) {
    return {
      status: 'blocked',
      title: 'Extension route blocked',
      message:
        'This route is turned off, cannot run, needs an update for this version of OpenWaggle, or is outside the active project scope.',
    } satisfies ExtensionRouteResolution
  }

  if (!entry.runtime || !entry.execution || !entry.entryPath) {
    return {
      status: 'invalid',
      title: 'Route contribution incomplete',
      message:
        'The route contribution is missing its renderer runtime, execution placement, or entry path.',
    } satisfies ExtensionRouteResolution
  }

  return {
    status: 'available',
    contribution: {
      entry,
      runtime: entry.runtime,
      execution: entry.execution,
      entryPath: entry.entryPath,
    },
  } satisfies ExtensionRouteResolution
}
