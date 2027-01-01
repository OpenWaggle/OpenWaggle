import type { HostUiChangeRequestPageChannel } from '@shared/types/host-ui-revision-41'
import type { HostUiRepositoryCloneChannel } from '@shared/types/host-ui-revision-43'
import type { HostUiRepositoryPublishChannel } from '@shared/types/host-ui-revision-46'
import * as Effect from 'effect/Effect'
import {
  type ChangeRequestPageReadChannel,
  runChangeRequestPageChannel as runChannel,
  runChangeRequestPageRead as runRead,
} from '../../../application/change-request-page-channels'
import type { PublishPushBranch } from '../../../application/repository-publish'
import { SqliteChangeRequestReviewDraftRepositoryLive } from '../../sqlite-change-request-review-draft-repository'
import { SqliteChangeRequestSessionWorkspacesLive } from '../../sqlite-change-request-session-workspaces'
import type { ChangeRequestPageHost } from '../../../services/source-control/change-request-page-backend'
import type { PullRequestToolBackend } from './pull-request-tool-context'

/*
 * The Pull requests page's channels (ADR 0108), bound here, in the pull request tools' module, to
 * the stores they use over the Host's database: the review drafts and the Sessions' Workspaces.
 * The Host's runtime provides only the database, so neither store is in the startup bundle.
 */

export function runChangeRequestPageRead(
  channel: ChangeRequestPageReadChannel,
  args: readonly unknown[],
  tools: PullRequestToolBackend,
  hosts: readonly ChangeRequestPageHost[] | null = null,
) {
  return runRead(channel, args, tools, hosts)
}

export function runChangeRequestPageChannel(
  channel:
    | HostUiChangeRequestPageChannel
    | HostUiRepositoryCloneChannel
    | HostUiRepositoryPublishChannel,
  args: readonly unknown[],
  tools: PullRequestToolBackend,
  pushBranch?: PublishPushBranch,
) {
  // One Effect of the channels' union, so the stores can be provided to it.
  return Effect.gen(function* () {
    return yield* runChannel(channel, args, tools, pushBranch)
  }).pipe(
    Effect.provide(SqliteChangeRequestSessionWorkspacesLive),
    Effect.provide(SqliteChangeRequestReviewDraftRepositoryLive),
  )
}
