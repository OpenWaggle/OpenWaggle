import { Schema } from '@shared/schema'
import type {
  ChangeRequestActionInput,
  ChangeRequestFailure,
  ChangeRequestTarget,
} from '@shared/types/change-request-driver'
import { type GitlabApi, mergeRequestPath } from './gitlab-api-client'
import { gitlabFailure } from './gitlab-api-failure'
import {
  mergeRequestOf,
  mergeRequestQuery,
  mergeRequestReply,
  mergeRequestVariables,
} from './gitlab-driver-context'
import { mergeMethodsOf, SquashRuleFields, squashRuleSelection } from './gitlab-driver-detail'
import { restWrite } from './gitlab-driver-mutation'

/*
 * A merge, or auto-merge, with the method the person chose. GitLab's merge call applies `squash`
 * only when it is true (`merge_request.update(squash: params[:squash]) if params[:squash]`, in
 * lib/api/merge_requests.rb from 15.0 to today), so `squash: false` leaves the request's stored
 * flag to decide, and a project that encourages squashing creates requests with it on. The merge
 * therefore reads the stored flag first and, when it differs from the chosen method, sets it
 * (`PUT merge_requests/:iid {squash}`) before it merges; a refused set merges nothing. A merge
 * GitLab then refuses leaves the flag as set. A project that always or never squashes fixes the
 * method, so the other one is refused before anything is written.
 *
 * The merge sends the head the person read as `sha`, so GitLab refuses with 409 when commits
 * arrived since.
 */

/** GitLab's sentence for a merge whose `sha` is no longer the head. */
const HEAD_MOVED = /sha does not match|head of source branch/iu

type MergeInput = Extract<
  ChangeRequestActionInput,
  { readonly action: 'merge' | 'enable-auto-merge' }
>

const SquashState = mergeRequestReply(
  Schema.Struct({
    squash: Schema.Boolean,
    squashOnMerge: Schema.Boolean,
    ...SquashRuleFields,
  }),
)

function headMoved(failure: ChangeRequestFailure) {
  return failure.code === 'rejected' && HEAD_MOVED.test(failure.message)
    ? gitlabFailure(
        'head-moved',
        'New commits arrived since the merge request was read, so GitLab did not merge it.',
      )
    : failure
}

/** The project fixes the method: say which one it allows. */
function fixedMethod(squash: boolean) {
  return gitlabFailure(
    'rejected',
    squash
      ? 'This project squashes every merge, so GitLab cannot create a merge commit without squashing.'
      : 'This project never squashes, so GitLab cannot squash this merge request.',
  )
}

/** The stored flag could not be set, so nothing was merged. */
function flagNotSet(squash: boolean, failure: ChangeRequestFailure) {
  return gitlabFailure(
    failure.code,
    `GitLab did not set the merge request to ${squash ? 'squash' : 'keep its commits'}, so OpenWaggle did not merge it. ${failure.message}`,
    failure.attention === undefined ? {} : { attention: failure.attention },
  )
}

/** Makes the request's stored squash flag match the method; null when it already does. */
async function matchSquashFlag(api: GitlabApi, target: ChangeRequestTarget, squash: boolean) {
  const read = await api.graphql({
    query: (lacking) => mergeRequestQuery(`squash squashOnMerge ${squashRuleSelection(lacking)}`),
    variables: mergeRequestVariables(target),
    schema: SquashState,
  })
  if (!read.ok) return read
  const request = mergeRequestOf(target, read.value)
  if (!request.ok) return request
  const allowed = mergeMethodsOf(request.value)
  if (!allowed.includes(squash ? 'squash' : 'merge')) return fixedMethod(!squash)
  if (allowed.length === 1 || request.value.squash === squash) return null
  const set = await restWrite(api, target, {
    method: 'PUT',
    path: mergeRequestPath(target.repository, target.number),
    body: { squash },
  })
  return set.ok ? null : flagNotSet(squash, set)
}

export async function merge(api: GitlabApi, target: ChangeRequestTarget, input: MergeInput) {
  if (input.method === 'rebase') {
    return gitlabFailure(
      'unsupported',
      'GitLab merges with or without squashing; the project decides the rest.',
    )
  }
  const squash = input.method === 'squash'
  const refused = await matchSquashFlag(api, target, squash)
  if (refused !== null) return refused
  const auto = input.action === 'enable-auto-merge'
  const merged = await restWrite(api, target, {
    method: 'PUT',
    path: `${mergeRequestPath(target.repository, target.number)}/merge`,
    body: {
      sha: input.expectedHeadCommit,
      squash,
      // `auto_merge` since GitLab 17.11; older hosts read the name it replaced.
      ...(auto ? { auto_merge: true, merge_when_pipeline_succeeds: true } : {}),
    },
  })
  return merged.ok ? merged : headMoved(merged)
}
