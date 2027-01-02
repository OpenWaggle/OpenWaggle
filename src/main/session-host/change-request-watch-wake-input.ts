import type { SessionId } from '@shared/types/brand'
import type { StoredChangeRequestWatch } from '../ports/change-request-watch-repository'
import { publishSessionHostEvent } from './session-host-events'

/** A watch change reaches windows as a change of the Session's links, which carry their watch. */
export function publishWatchChanged(sessionId: SessionId, kind: StoredChangeRequestWatch['kind']) {
  publishSessionHostEvent({
    kind: kind === 'issue' ? 'session-issues-changed' : 'session-change-requests-changed',
    sessionId,
  })
}

/** What a wake's transcript row names of its watch: the address, number and title. */
export function originJson(watch: StoredChangeRequestWatch) {
  return JSON.stringify({
    url: watch.identity.url,
    number: watch.identity.number,
    title: watch.title,
  })
}

export function wakeInput(watch: StoredChangeRequestWatch) {
  return {
    stateJson: watch.stateJson,
    pendingJson: watch.pendingJson,
    ending: watch.ending,
    commentOnlyWakes: watch.commentOnlyWakes,
    until: watch.watch.until,
    request: {
      url: watch.identity.url,
      number: watch.identity.number,
      title: watch.title,
      provider: watch.identity.provider,
    },
  }
}
