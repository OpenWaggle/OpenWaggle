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
  ok,
  mergeRequestQuery,
  mergeRequestReply,
  mergeRequestVariables,
} from './gitlab-driver-context'
import { mergeMethodsOf, SquashRuleFields, squashRuleSelection } from './gitlab-driver-detail'
import { restWrite } from './gitlab-driver-mutation'

/*
 * A merge, or auto-merge, with the method the person chose. GitLab's merge call applies `squash`
 * only when it is true (`merge_request.update(squash: params[:squash]) if params[:squash]`,
 * lib/api/merge_requests.rb), so a squash merge sends `squash: true` and GitLab sets the flag
 * itself. When it does changed in 18.11: before, after `not_allowed!` (the bare 405) and the first
 * 422; from 18.11, and in 18.10 behind a feature flag, before them (`build_merge_params` runs
 * first), so on a newer host a squash merge of a draft or of a request with a running pipeline sets
 * the flag and is refused. So after a refused squash merge of a request whose flag was off, whatever the
 * answer, the flag is read again and put back off only when it is now on; when that fails, or the
 * read does, or the merge's answer was lost (nothing more is written then), the failure says the
 * request may now be set to squash. `squash: false` leaves the request's stored flag to decide, and
 * a project that encourages squashing creates requests with it on, so a merge commit on such a
 * request first clears the flag (`PUT merge_requests/:iid {squash: false}`), after checking that
 * the head is still the one the person read, since that write takes no pin. A refused clear merges
 * nothing, and a lost answer to it says so and that GitLab may have cleared the flag. A merge
 * GitLab refuses after the clear puts the flag back; when that fails too, or the merge's answer was
 * lost, the failure says the request stays set to keep its commits, or may stay set when the
 * restore's answer was lost. A project that always or never squashes fixes the method, so the other
 * one is refused before anything is written.
 *
 * The merge sends the head the person read as `sha`, so GitLab refuses with 409 when commits
 * arrived since.
 */

/** GitLab's sentence for a merge whose `sha` is no longer the head. */
const HEAD_MOVED = /sha does not match|head of source branch/iu

/** GitLab's whole answer to a merge it cannot make now (lib/api/helpers.rb `not_allowed!`). */
const NOT_ALLOWED = '405 Method Not Allowed'

const MOVED = 'New commits arrived since the merge request was read, so GitLab did not merge it.'

type MergeInput = Extract<
  ChangeRequestActionInput,
  { readonly action: 'merge' | 'enable-auto-merge' }
>

const SquashState = mergeRequestReply(
  Schema.Struct({
    squash: Schema.Boolean,
    squashOnMerge: Schema.Boolean,
    diffHeadSha: Schema.NullOr(Schema.String),
    ...SquashRuleFields,
  }),
)

/**
 * GitLab's refusal as a person reads it: a moved head, or the bare 405 of `not_allowed!`, which
 * GitLab answers for a request it cannot merge now (a rule, a draft, a running check or a
 * conflict) without saying which.
 */
function refusalOf(failure: ChangeRequestFailure) {
  if (failure.code !== 'rejected') return failure
  if (HEAD_MOVED.test(failure.message)) return gitlabFailure('head-moved', MOVED)
  return failure.message === NOT_ALLOWED
    ? gitlabFailure(
        'rejected',
        `GitLab cannot merge this merge request now (${NOT_ALLOWED}). Read it again to see what blocks the merge.`,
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

/** A failure with a sentence added after GitLab's, its attention and retry time kept. */
function withSentence(failure: ChangeRequestFailure, sentence: string) {
  return gitlabFailure(failure.code, `${failure.message} ${sentence}`, {
    ...(failure.attention === undefined ? {} : { attention: failure.attention }),
    ...(failure.retryAt === undefined ? {} : { retryAt: failure.retryAt }),
  })
}

/** The stored flag could not be cleared, so nothing was merged. */
function flagNotCleared(failure: ChangeRequestFailure) {
  const said =
    failure.code === 'unknown'
      ? 'OpenWaggle did not merge the merge request, and GitLab may have cleared its squash setting.'
      : 'GitLab did not set the merge request to keep its commits, so OpenWaggle did not merge it.'
  return gitlabFailure(
    failure.code,
    `${said} ${failure.message}`,
    failure.attention === undefined ? {} : { attention: failure.attention },
  )
}

function setSquashFlag(api: GitlabApi, target: ChangeRequestTarget, squash: boolean) {
  return restWrite(api, target, {
    method: 'PUT',
    path: mergeRequestPath(target.repository, target.number),
    body: { squash },
  })
}

/**
 * Whether this merge must clear the stored flag first, or the refusal that ends it before any
 * write: a method the project forbids, or a head that moved before the clear.
 */
async function flagToClear(api: GitlabApi, target: ChangeRequestTarget, input: MergeInput) {
  const squash = input.method === 'squash'
  const read = await api.graphql({
    query: (lacking) =>
      mergeRequestQuery(`squash squashOnMerge diffHeadSha ${squashRuleSelection(lacking)}`),
    variables: mergeRequestVariables(target),
    schema: SquashState,
  })
  if (!read.ok) return read
  const request = mergeRequestOf(target, read.value)
  if (!request.ok) return request
  const allowed = mergeMethodsOf(request.value)
  if (!allowed.includes(squash ? 'squash' : 'merge')) return fixedMethod(!squash)
  const clear = !squash && allowed.length > 1 && request.value.squash
  if (clear && request.value.diffHeadSha !== input.expectedHeadCommit) {
    return gitlabFailure('head-moved', MOVED)
  }
  return ok({ clear, squashWasOff: squash && !request.value.squash })
}

/** A merge refused after the flag was cleared: the flag goes back, or the failure says it did not. */
async function afterClearedFlag(
  api: GitlabApi,
  target: ChangeRequestTarget,
  failure: ChangeRequestFailure,
) {
  const restored = failure.code === 'unknown' ? null : await setSquashFlag(api, target, true)
  if (restored?.ok === true) return failure
  // A lost merge answer leaves the cleared flag as it is; a lost restore answer may have set it.
  const stays = restored?.code === 'unknown' ? 'it may stay set' : 'it stays set'
  return withSentence(
    failure,
    `OpenWaggle cleared the merge request's squash setting for this merge, and ${stays} to keep its commits.`,
  )
}

const SquashFlag = mergeRequestReply(Schema.Struct({ squash: Schema.Boolean }))

/** The request's stored squash flag as GitLab has it now. */
async function storedSquash(api: GitlabApi, target: ChangeRequestTarget) {
  const read = await api.graphql({
    query: mergeRequestQuery('squash'),
    variables: mergeRequestVariables(target),
    schema: SquashFlag,
  })
  if (!read.ok) return null
  const request = mergeRequestOf(target, read.value)
  return request.ok ? request.value.squash : null
}

/**
 * A squash merge refused when the stored flag was off: GitLab may have set it on the way to the
 * refusal (before the bare 405 from 18.11), so it is read again and put back off only when it is on,
 * which asks for the edit right only when there is something to undo.
 */
async function afterSquashRefused(
  api: GitlabApi,
  target: ChangeRequestTarget,
  merged: ChangeRequestFailure,
  refused: ChangeRequestFailure,
) {
  const MAY_BE_SET = 'GitLab may have set the merge request to squash its commits.'
  if (merged.code === 'unknown') return withSentence(refused, MAY_BE_SET)
  const squash = await storedSquash(api, target)
  if (squash === false) return refused
  if (squash === null) return withSentence(refused, MAY_BE_SET)
  const restored = await setSquashFlag(api, target, false)
  return restored.ok
    ? refused
    : withSentence(refused, `${MAY_BE_SET} OpenWaggle could not set it back.`)
}

export async function merge(api: GitlabApi, target: ChangeRequestTarget, input: MergeInput) {
  if (input.method === 'rebase') {
    return gitlabFailure(
      'unsupported',
      'GitLab merges with or without squashing; the project decides the rest.',
    )
  }
  const squash = input.method === 'squash'
  const clear = await flagToClear(api, target, input)
  if (!clear.ok) return clear
  if (clear.value.clear) {
    const cleared = await setSquashFlag(api, target, false)
    if (!cleared.ok) return flagNotCleared(cleared)
  }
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
  if (merged.ok) return merged
  const refused = refusalOf(merged)
  if (clear.value.clear) return afterClearedFlag(api, target, refused)
  return clear.value.squashWasOff ? afterSquashRefused(api, target, merged, refused) : refused
}
