import type { SourceControlRepositoryIdentity } from '@shared/types/change-request'
import type { ChangeRequestsChangedEvent } from '@shared/types/change-request-page'
import { linkedChangeRequestKey, parseChangeRequestUrl } from '@shared/utils/change-request-url'

/*
 * The sessionless `change-requests-changed` event (ADR 0108), from every change the change-request
 * service reports. Changes come in bursts (a write drops and re-reads several sections), so the
 * changes of one request within a short window go out as one event, `write` winning over `read`.
 */

/** How long the changes of one request gather before their one event. */
export const CHANGE_REQUEST_EVENT_DELAY_MS = 250

export interface ChangeRequestServiceChange {
  readonly repository: SourceControlRepositoryIdentity
  readonly number: number
  readonly reason: 'write' | 'invalidated' | 'host-event' | 'read-changed'
}

const CANONICAL_PATHS: Readonly<Record<SourceControlRepositoryIdentity['provider'], string>> = {
  github: 'pull',
  gitlab: '-/merge_requests',
}

/** The request's canonical address and key, as a window keys its reads. */
function addressOf(change: ChangeRequestServiceChange) {
  const { provider, host, owner, repository } = change.repository
  const raw = `https://${host}/${owner}/${repository}/${CANONICAL_PATHS[provider]}/${String(change.number)}`
  const identity = parseChangeRequestUrl(raw, () => true)
  return identity === null ? null : { key: linkedChangeRequestKey(identity), url: identity.url }
}

export function createChangeRequestEventPublisher(
  publish: (event: ChangeRequestsChangedEvent) => void,
  delayMs: number = CHANGE_REQUEST_EVENT_DELAY_MS,
) {
  const pending = new Map<string, ChangeRequestsChangedEvent>()
  let timer: ReturnType<typeof setTimeout> | null = null
  const flush = () => {
    timer = null
    const events = [...pending.values()]
    pending.clear()
    for (const event of events) publish(event)
  }
  return {
    onChange: (change: ChangeRequestServiceChange) => {
      const address = addressOf(change)
      if (address === null) return
      const kind = change.reason === 'write' ? 'write' : 'read'
      const previous = pending.get(address.key)
      pending.set(address.key, {
        kind: 'change-requests-changed',
        ...address,
        change: previous?.change === 'write' ? 'write' : kind,
      })
      timer ??= setTimeout(flush, delayMs)
    },
    stop: () => {
      if (timer !== null) clearTimeout(timer)
      timer = null
      pending.clear()
    },
  }
}
