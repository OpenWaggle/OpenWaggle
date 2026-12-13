import { randomUUID } from 'node:crypto'
import { isAllowedClientRequestUrl } from '@shared/schemas/session-host-machine-events'
import type { ClientRequestPurpose } from '@shared/types/session-host-event'
import { publishSessionHostEvent } from '../session-host/session-host-events'
import { isDesktopAppConnected } from './desktop-notifications/desktop-app-presence'

/** A client ignores a request it receives later than this, such as one replayed much later. */
export const CLIENT_REQUEST_TTL_MS = 5 * 60_000

export interface ClientAction {
  readonly kind: 'open-url'
  readonly url: string
  readonly purpose: ClientRequestPurpose
}

/** The Host asked a client to open a URL that is neither `https:` nor a loopback `http:` page. */
export class ClientRequestUrlRefusedError extends Error {
  constructor() {
    super('The Session Host only asks a client to open https pages and loopback callback pages.')
    this.name = 'ClientRequestUrlRefusedError'
  }
}

/**
 * Asks a connected desktop app to act for the Host (ADR 0079), such as opening a sign-in page in
 * the person's browser. `sent` means at least one desktop app holds the unscoped event
 * subscription that receives it; `no-client` means none does, and nothing was published, so a
 * desktop app that connects later does not open a stale page. The caller then shows or logs the
 * link instead.
 */
export function requestClientAction(
  action: ClientAction,
  options: { readonly now?: number; readonly ttlMs?: number } = {},
) {
  if (!isAllowedClientRequestUrl(action.url)) throw new ClientRequestUrlRefusedError()
  if (!isDesktopAppConnected()) return 'no-client' as const
  publishSessionHostEvent({
    kind: 'client-request',
    request: {
      requestId: randomUUID(),
      kind: action.kind,
      url: action.url,
      purpose: action.purpose,
      expiresAt: (options.now ?? Date.now()) + (options.ttlMs ?? CLIENT_REQUEST_TTL_MS),
    },
  })
  return 'sent' as const
}
