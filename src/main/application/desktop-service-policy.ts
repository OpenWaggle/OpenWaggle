import type {
  DesktopFenceRecord,
  DesktopMutationScope,
  DesktopServiceCommand,
} from '@shared/types/desktop-service'
import { platformPath } from '../platform/platform-services'

export function desktopPathContains(root: string, candidate: string) {
  const path = platformPath()
  const relative = path.relative(path.resolve(root), path.resolve(candidate))
  return (
    relative === '' ||
    (!relative.startsWith(`..${path.sep}`) && relative !== '..' && !path.isAbsolute(relative))
  )
}

export function desktopScopesOverlap(a: DesktopMutationScope, b: DesktopMutationScope) {
  if (a.kind === 'owner' && b.kind === 'owner') return a.ownerKey === b.ownerKey
  if (a.kind === 'path' && b.kind === 'path') {
    return (
      desktopPathContains(a.directoryPath, b.directoryPath) ||
      desktopPathContains(b.directoryPath, a.directoryPath)
    )
  }
  // Owner/path intersections are additionally serialized by the actual GUI native fences.
  return false
}

export function desktopCommandTouchesFence(
  command: DesktopServiceCommand,
  fence: DesktopFenceRecord,
) {
  if (
    command.service !== 'browser' ||
    command.operation === 'deleteOwner' ||
    command.operation === 'inspectOwner'
  ) {
    return false
  }
  return fence.scope.kind === 'owner'
    ? command.scope.sessionId === fence.scope.ownerKey
    : desktopPathContains(fence.scope.directoryPath, command.scope.workingPath)
}

/**
 * Read-only presence queries. With a proven native-free desktop (never adopted or cleanly
 * closed) they have a definite answer without a GUI: nothing native exists. Terminals run in the
 * Session Host since revision 35 (ADR 0079), so only browser tabs are asked about here.
 */
export function isDesktopPresenceInspection(command: DesktopServiceCommand) {
  return command.service === 'browser' && command.operation === 'inspectOwner'
}

/** Only narrow cleanup can execute without a native owner or during orderly shutdown. */
export function desktopCleanupMatchesFence(
  command: DesktopServiceCommand,
  fence: DesktopFenceRecord,
) {
  if (fence.state !== 'active') return false
  return (
    command.service === 'browser' &&
    command.operation === 'deleteOwner' &&
    fence.scope.kind === 'owner' &&
    command.ownerKey === fence.scope.ownerKey
  )
}
