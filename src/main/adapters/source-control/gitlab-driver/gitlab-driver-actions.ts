import { matchBy } from '@openwaggle/ts-match'
import { Schema } from '@shared/schema'
import type {
  ChangeRequestActionInput,
  ChangeRequestOutcome,
  ChangeRequestTarget,
} from '@shared/types/change-request-driver'
import type { ChangeRequestDetail } from '@shared/types/change-request-hosted'
import { type GitlabApi, mergeRequestPath, projectSegment } from './gitlab-api-client'
import { gitlabFailure } from './gitlab-api-failure'
import {
  mergeRequestOf,
  mergeRequestQuery,
  ok,
  mergeRequestReply,
  mergeRequestVariables,
} from './gitlab-driver-context'
import { merge } from './gitlab-driver-merge'
import { mutate, requestInput, restWrite } from './gitlab-driver-mutation'
import { type RebaseClock, rebase } from './gitlab-driver-rebase'
import { repositoryOfPath } from './gitlab-driver-schemas'

/*
 * Lifecycle actions, one call each but a merge (`gitlab-driver-merge.ts`) and deleting the source
 * branch, which first reads the request and the branch (three calls). "Update branch" is GitLab's
 * rebase, which waits for GitLab's worker (`gitlab-driver-rebase.ts`). Each answers null: the
 * caller reads the request again.
 */

type Outcome = Promise<ChangeRequestOutcome<ChangeRequestDetail | null>>

const SourceReply = mergeRequestReply(
  Schema.Struct({
    state: Schema.String,
    diffHeadSha: Schema.NullOr(Schema.String),
    sourceBranch: Schema.String,
    sourceBranchExists: Schema.Boolean,
    sourceProject: Schema.NullOr(Schema.Struct({ fullPath: Schema.String })),
  }),
)

const BranchSchema = Schema.Struct({ commit: Schema.Struct({ id: Schema.String }) })

/** The states in which a request is done with its branch; `opened` and `locked` (merging) are not. */
const FINISHED_STATES = new Set(['closed', 'merged'])

function branchGone() {
  return gitlabFailure('not-found', "The merge request's branch is already deleted.")
}

/**
 * Deletes the source branch in the project it lives in, a fork's included, with the GitHub
 * driver's rules: never while the request is open, and never when the branch has commits the
 * request does not have (pushed after it closed). The branch's commit needs its name, which only
 * the first read gives, so it is a second read.
 */
async function deleteSourceBranch(api: GitlabApi, target: ChangeRequestTarget) {
  const reply = await api.graphql({
    query: mergeRequestQuery(
      'state diffHeadSha sourceBranch sourceBranchExists sourceProject { fullPath }',
    ),
    variables: mergeRequestVariables(target),
    schema: SourceReply,
  })
  if (!reply.ok) return reply
  const request = mergeRequestOf(target, reply.value)
  if (!request.ok) return request
  const { state, diffHeadSha, sourceBranch, sourceBranchExists, sourceProject } = request.value
  if (!FINISHED_STATES.has(state)) {
    return gitlabFailure('rejected', 'Close or merge the merge request before deleting its branch.')
  }
  if (!sourceBranchExists) return branchGone()
  const project = sourceProject === null ? null : repositoryOfPath(api.host, sourceProject.fullPath)
  if (project === null) {
    return gitlabFailure('not-found', 'The source project of this merge request is gone or hidden.')
  }
  const path = `${projectSegment(project)}/repository/branches/${encodeURIComponent(sourceBranch)}`
  const branch = await api.rest({ path }, BranchSchema)
  if (!branch.ok) return branch.code === 'not-found' ? branchGone() : branch
  if (diffHeadSha === null || branch.value.commit.id !== diffHeadSha) {
    return gitlabFailure('head-moved', 'The branch has commits this merge request does not have.')
  }
  const deleted = await api.rest({ method: 'DELETE', path }, Schema.Unknown)
  if (deleted.ok) return ok(null)
  return deleted.code === 'not-found' ? branchGone() : deleted
}

function setDraft(api: GitlabApi, target: ChangeRequestTarget, draft: boolean) {
  return mutate(api, 'mergeRequestSetDraft', 'MergeRequestSetDraftInput', {
    ...requestInput(target),
    draft,
  })
}

function stateEvent(api: GitlabApi, target: ChangeRequestTarget, event: 'close' | 'reopen') {
  return restWrite(api, target, {
    method: 'PUT',
    path: mergeRequestPath(target.repository, target.number),
    body: { state_event: event },
  })
}

export function runAction(
  api: GitlabApi,
  target: ChangeRequestTarget,
  input: ChangeRequestActionInput,
  clock: RebaseClock = {},
) {
  const path = mergeRequestPath(target.repository, target.number)
  const outcome: Outcome = matchBy(input, 'action')
    .with('merge', 'enable-auto-merge', (value) => merge(api, target, value))
    .with('disable-auto-merge', () =>
      restWrite(api, target, {
        method: 'POST',
        path: `${path}/cancel_merge_when_pipeline_succeeds`,
      }),
    )
    .with('ready', () => setDraft(api, target, false))
    .with('draft', () => setDraft(api, target, true))
    .with('close', () => stateEvent(api, target, 'close'))
    .with('reopen', () => stateEvent(api, target, 'reopen'))
    .with('delete-branch', () => deleteSourceBranch(api, target))
    .with('update-branch', (value) =>
      value.method === 'merge'
        ? Promise.resolve(
            gitlabFailure('unsupported', 'GitLab updates a source branch by rebasing it only.'),
          )
        : rebase(api, target, clock),
    )
    .exhaustive()
  return outcome
}
