import { matchBy } from '@openwaggle/ts-match'
import { Schema } from '@shared/schema'
import type {
  ChangeRequestActionInput,
  ChangeRequestFailure,
  ChangeRequestOutcome,
  ChangeRequestTarget,
} from '@shared/types/change-request-driver'
import type { ChangeRequestDetail } from '@shared/types/change-request-hosted'
import { type GitlabApi, mergeRequestPath, projectSegment } from './gitlab-api-client'
import { gitlabFailure } from './gitlab-api-failure'
import {
  mergeRequestOf,
  mergeRequestQuery,
  mergeRequestReply,
  mergeRequestVariables,
} from './gitlab-driver-context'
import { mutate, requestInput, restWrite } from './gitlab-driver-mutation'
import { repositoryOfPath } from './gitlab-driver-schemas'

/*
 * Lifecycle actions, one call each but deleting the source branch, which first reads which
 * project and branch that is. A merge, and auto-merge, send the head the person read as `sha`, so
 * GitLab refuses with 409 when commits arrived since. GitLab merges with or without squashing (the
 * project's merge method decides the rest); "update branch" is GitLab's rebase. Each answers null:
 * the caller reads the request again.
 */

/** GitLab's sentence for a merge whose `sha` is no longer the head. */
const HEAD_MOVED = /sha does not match|head of source branch/iu

type Outcome = Promise<ChangeRequestOutcome<ChangeRequestDetail | null>>

function headMoved(failure: ChangeRequestFailure) {
  return failure.code === 'rejected' && HEAD_MOVED.test(failure.message)
    ? gitlabFailure(
        'head-moved',
        'New commits arrived since the merge request was read, so GitLab did not merge it.',
      )
    : failure
}

async function merge(
  api: GitlabApi,
  target: ChangeRequestTarget,
  input: Extract<ChangeRequestActionInput, { readonly action: 'merge' | 'enable-auto-merge' }>,
) {
  if (input.method === 'rebase') {
    return gitlabFailure(
      'unsupported',
      'GitLab merges with or without squashing; the project decides the rest.',
    )
  }
  const auto = input.action === 'enable-auto-merge'
  const merged = await restWrite(api, target, {
    method: 'PUT',
    path: `${mergeRequestPath(target.repository, target.number)}/merge`,
    body: {
      sha: input.expectedHeadCommit,
      squash: input.method === 'squash',
      // `auto_merge` since GitLab 17.11; older hosts read the name it replaced.
      ...(auto ? { auto_merge: true, merge_when_pipeline_succeeds: true } : {}),
    },
  })
  return merged.ok ? merged : headMoved(merged)
}

const SourceReply = mergeRequestReply(
  Schema.Struct({
    sourceBranch: Schema.String,
    state: Schema.String,
    sourceProject: Schema.NullOr(Schema.Struct({ fullPath: Schema.String })),
  }),
)

/** Deletes the source branch in the project it lives in, a fork's included. */
async function deleteSourceBranch(api: GitlabApi, target: ChangeRequestTarget) {
  const reply = await api.graphql({
    query: mergeRequestQuery('sourceBranch state sourceProject { fullPath }'),
    variables: mergeRequestVariables(target),
    schema: SourceReply,
  })
  if (!reply.ok) return reply
  const request = mergeRequestOf(target, reply.value)
  if (!request.ok) return request
  const source = request.value.sourceProject
  const project = source === null ? null : repositoryOfPath(api.host, source.fullPath)
  if (project === null) {
    return gitlabFailure('not-found', 'The source project of this merge request is gone or hidden.')
  }
  return restWrite(api, target, {
    method: 'DELETE',
    path: `${projectSegment(project)}/repository/branches/${encodeURIComponent(request.value.sourceBranch)}`,
  })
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
        : restWrite(api, target, { method: 'PUT', path: `${path}/rebase` }),
    )
    .exhaustive()
  return outcome
}
