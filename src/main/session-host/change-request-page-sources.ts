import * as Effect from 'effect/Effect'
import { createChangeRequestEventPublisher } from '../application/change-request-change-events'
import { installChangeRequestProjectPaths } from '../application/change-request-page-live-backend'
import { SessionRepository } from '../ports/session-repository'
import { changeRequestService } from '../services/source-control/change-request-service-runtime'
import { publishSessionHostEvent } from './session-host-events'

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
