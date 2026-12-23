import type { SessionId } from '@shared/types/brand'
import type { SidebarChangeRequestHost } from '../state/sidebar-change-request-store'

// The Summary's components open a request (ADR 0048's destination); one import site, one preload list.
const loadSummaryComponents = () => import('@/features/session-summary/components')

/**
 * Opens a linked request where the person's Change request open destination says
 * (`openChangeRequestAtDestination`): the inspector by default, the provider's page otherwise.
 * The Summary's components load with the chat; this joins them on the first press.
 */
export async function openSessionChangeRequest(input: {
  readonly host: SidebarChangeRequestHost
  readonly sessionId: SessionId
  readonly projectPath: string | null
  readonly url: string
}) {
  const { openChangeRequestAtDestination } = await loadSummaryComponents()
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
  const { openChangeRequestAtDestination } = await loadSummaryComponents()
  await openChangeRequestAtDestination({
    url: input.url,
    projectPath: input.projectPath,
    ownerKey: String(input.sessionId),
    openInInspector: null,
  })
}
