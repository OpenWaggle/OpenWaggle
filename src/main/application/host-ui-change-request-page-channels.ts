import type { HostBackedGuiChannel } from '@shared/types/host-ui-protocol'
import {
  HOST_UI_REVISION_41_CHANGE_REQUEST_PAGE_CHANNELS,
  type HostUiChangeRequestPageChannel,
} from '@shared/types/host-ui-revision-41'
import {
  HOST_UI_REVISION_43_REPOSITORY_CLONE_CHANNELS,
  type HostUiRepositoryCloneChannel,
} from '@shared/types/host-ui-revision-43'
import {
  HOST_UI_REVISION_44_REPOSITORY_PUBLISH_CHANNELS,
  type HostUiRepositoryPublishChannel,
} from '@shared/types/host-ui-revision-44'
import * as Effect from 'effect/Effect'
import {
  LIVE_PULL_REQUEST_TOOL_BACKEND,
  loadPullRequestTools,
} from '../adapters/pi/pull-request-tools/pull-request-tools-extension'
import { GITHUB_CHANGE_REQUESTS_UNAVAILABLE } from '../adapters/source-control/github-change-requests/github-change-requests-module'
import { createLogger } from '../logger'
import { pushCurrentBranch } from '../services/git/push-service'
import { gitPushSignIn } from '../services/source-control/git-host-sign-in'
import { connectedChangeRequestHosts } from '../services/source-control/source-control-hosts-list'
import { sourceControlSettingsAccess } from '../services/source-control/source-control-runtime'
import type { ChangeRequestPageReadChannel } from './change-request-page-channels'

/*
 * The routing of the Pull requests page's channels (issue #702, ADR 0108). Everything past it (the
 * reads, the writes, the review drafts, Work on this and the Sessions linked to the rows) loads
 * with the pull request tools' module on the first call (change-request-page-channels.ts).
 */

const logger = createLogger('change-request-page')
let pullRequestToolsLoaded = false

export function isHostUiChangeRequestPageChannel(
  channel: HostBackedGuiChannel,
): channel is
  | HostUiChangeRequestPageChannel
  | HostUiRepositoryCloneChannel
  | HostUiRepositoryPublishChannel {
  return (
    HOST_UI_REVISION_41_CHANGE_REQUEST_PAGE_CHANNELS.some((candidate) => candidate === channel) ||
    HOST_UI_REVISION_43_REPOSITORY_CLONE_CHANNELS.some((candidate) => candidate === channel) ||
    HOST_UI_REVISION_44_REPOSITORY_PUBLISH_CHANNELS.some((candidate) => candidate === channel)
  )
}

/** The pull request tools' module, or why it could not load. */
export const loadChangeRequestPageModule = Effect.promise(() =>
  loadPullRequestTools().then(
    (api) => {
      pullRequestToolsLoaded = true
      return { api, cause: null }
    },
    (cause: unknown) => ({ api: null, cause }),
  ),
)

function isListActiveRepositoryCloneCall(channel: string, args: readonly unknown[]) {
  if (channel !== 'change-requests:repository-clone' || args.length !== 1) return false
  const first = args[0]
  return (
    typeof first === 'object' &&
    first !== null &&
    'action' in first &&
    first.action === 'list-active'
  )
}

function unavailable(channel: string, cause: unknown) {
  logger.warn('Failed to load the Pull requests page for a window', {
    channel,
    error: String(cause),
  })
  return Effect.fail(new Error(GITHUB_CHANGE_REQUESTS_UNAVAILABLE))
}

/** Runs a page channel in the module. One that cannot load fails the call, logged with why. */
export function dispatchHostUiChangeRequestPageOperation(
  channel:
    | HostUiChangeRequestPageChannel
    | HostUiRepositoryCloneChannel
    | HostUiRepositoryPublishChannel,
  args: readonly unknown[],
) {
  // Reconnect hydration asks for active clones; if the lazy module never loaded, none can be active.
  if (!pullRequestToolsLoaded && isListActiveRepositoryCloneCall(channel, args)) {
    return Effect.succeed({ clones: [] })
  }
  return Effect.gen(function* () {
    const { api, cause } = yield* loadChangeRequestPageModule
    if (api === null) return yield* unavailable(channel, cause)
    return yield* api.runChangeRequestPageChannel(
      channel,
      args,
      LIVE_PULL_REQUEST_TOOL_BACKEND,
      (projectPath, remoteName) =>
        pushCurrentBranch(projectPath, remoteName, undefined, gitPushSignIn),
    )
  })
}

/** What the list and the figure answer with no connected host, before the module loads. */
const UNCONNECTED: Readonly<Record<string, object>> = {
  'change-requests:list': { hosts: [] },
  'change-requests:figure': { count: 0, capped: false, hosts: [] },
}

/**
 * Runs one of the page's reads in the module, as `dispatchHostUiChangeRequestPageOperation`. The
 * list and the figure with no connected host answer empty here, so a person with no account
 * loads no module for the Sidebar (ADR 0108).
 */
export function dispatchChangeRequestPageRead(
  channel: ChangeRequestPageReadChannel,
  args: readonly unknown[],
) {
  return Effect.gen(function* () {
    const empty = UNCONNECTED[channel]
    // A host list that cannot be read leaves the answer to the module, which says why.
    const hosts =
      empty === undefined
        ? null
        : yield* Effect.promise(() =>
            connectedChangeRequestHosts(sourceControlSettingsAccess()).catch(() => null),
          )
    if (hosts?.length === 0) return empty
    const { api, cause } = yield* loadChangeRequestPageModule
    if (api === null) return yield* unavailable(channel, cause)
    // The hosts just read serve the module too, so one read asks for them once.
    return yield* api.runChangeRequestPageRead(channel, args, LIVE_PULL_REQUEST_TOOL_BACKEND, hosts)
  })
}
