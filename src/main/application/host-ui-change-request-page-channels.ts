import type { HostBackedGuiChannel } from '@shared/types/host-ui-protocol'
import {
  HOST_UI_REVISION_40_CHANGE_REQUEST_PAGE_CHANNELS,
  type HostUiChangeRequestPageChannel,
} from '@shared/types/host-ui-revision-40'
import * as Effect from 'effect/Effect'
import {
  LIVE_PULL_REQUEST_TOOL_BACKEND,
  loadPullRequestTools,
} from '../adapters/pi/pull-request-tools/pull-request-tools-extension'
import { GITHUB_CHANGE_REQUESTS_UNAVAILABLE } from '../adapters/source-control/github-change-requests/github-change-requests-module'
import { createLogger } from '../logger'
import type { ChangeRequestPageReadChannel } from './change-request-page-channels'

/*
 * The routing of the Pull requests page's channels (issue #702, ADR 0108). Everything past it (the
 * reads, the writes, the review drafts, Work on this and the Sessions linked to the rows) loads
 * with the pull request tools' module on the first call (change-request-page-channels.ts).
 */

const logger = createLogger('change-request-page')

export function isHostUiChangeRequestPageChannel(
  channel: HostBackedGuiChannel,
): channel is HostUiChangeRequestPageChannel {
  return HOST_UI_REVISION_40_CHANGE_REQUEST_PAGE_CHANNELS.some((candidate) => candidate === channel)
}

/** The pull request tools' module, or why it could not load. */
export const loadChangeRequestPageModule = Effect.promise(() =>
  loadPullRequestTools().then(
    (api) => ({ api, cause: null }),
    (cause: unknown) => ({ api: null, cause }),
  ),
)

function unavailable(channel: string, cause: unknown) {
  logger.warn('Failed to load the Pull requests page for a window', {
    channel,
    error: String(cause),
  })
  return Effect.fail(new Error(GITHUB_CHANGE_REQUESTS_UNAVAILABLE))
}

/** Runs a page channel in the module. One that cannot load fails the call, logged with why. */
export function dispatchHostUiChangeRequestPageOperation(
  channel: HostUiChangeRequestPageChannel,
  args: readonly unknown[],
) {
  return Effect.gen(function* () {
    const { api, cause } = yield* loadChangeRequestPageModule
    if (api === null) return yield* unavailable(channel, cause)
    return yield* api.runChangeRequestPageChannel(channel, args, LIVE_PULL_REQUEST_TOOL_BACKEND)
  })
}

/** Runs one of the page's reads in the module, as `dispatchHostUiChangeRequestPageOperation`. */
export function dispatchChangeRequestPageRead(
  channel: ChangeRequestPageReadChannel,
  args: readonly unknown[],
) {
  return Effect.gen(function* () {
    const { api, cause } = yield* loadChangeRequestPageModule
    if (api === null) return yield* unavailable(channel, cause)
    return yield* api.runChangeRequestPageRead(channel, args, LIVE_PULL_REQUEST_TOOL_BACKEND)
  })
}
