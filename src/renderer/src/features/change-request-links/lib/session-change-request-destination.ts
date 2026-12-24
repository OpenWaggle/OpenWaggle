import type { SessionId } from '@shared/types/brand'
import { loadSessionSummaryComponents } from '@/features/session-summary'
import type { SidebarChangeRequestHost } from '../model/sidebar-change-request'

/**
 * Opens a linked request where the person's Change request open destination says
 * (`openChangeRequestAtDestination`): the inspector by default, the provider's page otherwise.
 * The card itself is part of the Summary's components (ADR 0048's destination), already loaded.
 */
export async function openSessionChangeRequest(input: {
  readonly host: SidebarChangeRequestHost
  readonly sessionId: SessionId
  readonly projectPath: string | null
  readonly url: string
}) {
  const { openChangeRequestAtDestination } = await loadSessionSummaryComponents()
  let opened: Promise<unknown> = Promise.resolve()
  await openChangeRequestAtDestination({
    url: input.url,
    projectPath: input.projectPath,
    ownerKey: String(input.sessionId),
    openInInspector: (target) => {
      opened = input.host.openInApp(input.sessionId, target)
    },
  })
  await opened
}

/**
 * Opens a request on its provider's site, wherever the Session's web links open: the same open,
 * with no inspector to offer.
 */
export async function openSessionChangeRequestOnSite(input: {
  readonly sessionId: SessionId
  readonly projectPath: string | null
  readonly url: string
}) {
  const { openChangeRequestAtDestination } = await loadSessionSummaryComponents()
  await openChangeRequestAtDestination({
    url: input.url,
    projectPath: input.projectPath,
    ownerKey: String(input.sessionId),
    openInInspector: null,
  })
}
