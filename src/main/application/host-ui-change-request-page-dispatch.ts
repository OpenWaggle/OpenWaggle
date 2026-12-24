import * as Effect from 'effect/Effect'
import { loadPullRequestTools } from '../adapters/pi/pull-request-tools/pull-request-tools-extension'
import { GITHUB_CHANGE_REQUESTS_UNAVAILABLE } from '../adapters/source-control/github-change-requests/github-change-requests-module'
import { createLogger } from '../logger'
import { LIVE_CHANGE_REQUEST_PAGE_BACKEND } from './change-request-page-live-backend'
import { invalidHostUiInput } from './host-ui-operation-validation'

/*
 * The Pull requests page's sessionless channels (issue #702, ADR 0108): the list across hosts and
 * the Sidebar's figure. Their arguments are decoded and their reads run in the pull request tools'
 * module, which loads on the first call; here a refused argument becomes the Host's usual refusal.
 */

const logger = createLogger('change-request-page')

type PullRequestToolsApi = Awaited<ReturnType<typeof loadPullRequestTools>>

/** A module that cannot load fails the call with why, logged with its cause. */
export function loadedPullRequestTools<T>(
  what: string,
  run: (api: PullRequestToolsApi) => Promise<T>,
) {
  return Effect.tryPromise({
    try: async () => run(await loadPullRequestTools()),
    catch: (cause) => {
      logger.warn(`Failed to ${what} for a window`, { error: String(cause) })
      return new Error(GITHUB_CHANGE_REQUESTS_UNAVAILABLE)
    },
  })
}

export function listChangeRequests(rawQuery: unknown) {
  return loadedPullRequestTools('list change requests', (api) =>
    api.listChangeRequestsFromWindow(rawQuery, LIVE_CHANGE_REQUEST_PAGE_BACKEND),
  ).pipe(
    Effect.flatMap((answer) =>
      answer.ok ? Effect.succeed(answer.value) : invalidHostUiInput(answer.invalid),
    ),
  )
}

export function readChangeRequestFigure() {
  return loadedPullRequestTools('count the requests waiting on review', (api) =>
    api.readReviewFigure(LIVE_CHANGE_REQUEST_PAGE_BACKEND),
  )
}
