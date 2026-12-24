import type { SourceControlRepositoryIdentity } from '@shared/types/change-request'
import type { ChangeRequestsChangedEvent } from '@shared/types/change-request-page'
import { linkedChangeRequestKey, parseChangeRequestUrl } from '@shared/utils/change-request-url'
import * as Effect from 'effect/Effect'
import { SessionRepository } from '../ports/session-repository'
import { changeRequestService } from '../services/source-control/change-request-service-runtime'
import { publishSessionHostEvent } from './session-host-events'

/*
 * The sessionless `change-requests-changed` event (ADR 0108), from every change the change-request
 * service reports. Changes come in bursts (a write drops and re-reads several sections), so the
 * changes of one request within a short window go out as one event, `write` winning over `read`.
 */

/** How long the changes of one request gather before their one event. */
const CHANGE_REQUEST_EVENT_DELAY_MS = 250

interface ChangeRequestServiceChange {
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

type ProjectPaths = () => Promise<readonly string[]>

let projectPaths: ProjectPaths | null = null

/** The Session Host's projects' paths, for the page's live backend; null in any other process. */
export function changeRequestProjectPaths() {
  return projectPaths
}

function installChangeRequestProjectPaths(next: ProjectPaths) {
  projectPaths = next
  return () => {
    if (projectPaths === next) projectPaths = null
  }
}

/** Project paths one page of the catalog lists, and the most the Pull requests page reads. */
const PROJECT_PAGE_SIZE = 200
const MAX_PROJECT_PATHS = 1000

/**
 * What the Pull requests page needs from the Session Host (ADR 0108): its projects' paths, to find
 * each one's repository, and the sessionless `change-requests-changed` event for every change the
 * change-request service reports. Subscribing loads nothing: the service's module loads on the
 * first read or write.
 */
export const installChangeRequestPageSources = Effect.gen(function* () {
  const sessions = yield* SessionRepository
  const listPaths = Effect.gen(function* () {
    const paths: string[] = []
    let cursor: string | undefined
    while (paths.length < MAX_PROJECT_PATHS) {
      const page = yield* sessions.listProjectPage(PROJECT_PAGE_SIZE, cursor)
      paths.push(...page.paths)
      if (page.nextCursor === undefined) break
      cursor = page.nextCursor
    }
    return paths.slice(0, MAX_PROJECT_PATHS)
  })
  const releasePaths = installChangeRequestProjectPaths(() => Effect.runPromise(listPaths))
  const publisher = createChangeRequestEventPublisher(publishSessionHostEvent)
  const releaseChanges = changeRequestService().onAnyChange(publisher.onChange)
  yield* Effect.addFinalizer(() =>
    Effect.sync(() => {
      releasePaths()
      releaseChanges()
      publisher.stop()
    }),
  )
})
