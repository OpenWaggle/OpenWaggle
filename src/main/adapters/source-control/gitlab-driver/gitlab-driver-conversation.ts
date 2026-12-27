import { Schema } from '@shared/schema'
import type {
  ChangeRequestCommentUpdate,
  ChangeRequestReactionInput,
  ChangeRequestThreadReply,
  ChangeRequestThreadResolution,
} from '@shared/types/change-request-conversation'
import type {
  ChangeRequestTarget,
  ChangeRequestUpdateInput,
} from '@shared/types/change-request-driver'
import { type GitlabApi, mergeRequestPath } from './gitlab-api-client'
import { gitlabFailure } from './gitlab-api-failure'
import {
  mergeRequestOf,
  mergeRequestQuery,
  mergeRequestReply,
  mergeRequestVariables,
  ok,
  onRequest,
} from './gitlab-driver-context'
import { verdictRefusal } from './gitlab-driver-verdicts'
import { mutate, restWrite } from './gitlab-driver-mutation'
import { AWARD_NAMES } from './gitlab-driver-reactions'
import { idNumber } from './gitlab-driver-schemas'
import { draftTitle } from './gitlab-driver-draft-title'

/*
 * Comments, replies, thread resolution, reactions and edits of the request itself. Ids are the
 * GitLab global ids the activity read gave out: a note's REST id is its number, a discussion's
 * the hex id at the end. Each write is one call, except a reaction to the description, which
 * first reads the request's own global id.
 */

const DISCUSSION_ID = /^[0-9a-f]+$/u

function noteNumber(commentId: string) {
  return commentId.startsWith('gid://gitlab/') ? idNumber(commentId) : null
}

function discussionId(threadId: string) {
  const tail = threadId.slice(threadId.lastIndexOf('/') + 1)
  return threadId.startsWith('gid://gitlab/Discussion/') && DISCUSSION_ID.test(tail) ? tail : null
}

function foreignId(what: string, id = '') {
  const refusal = verdictRefusal(id)
  if (refusal !== null) return gitlabFailure('invalid-target', refusal)
  return gitlabFailure('invalid-target', `This is not the id of a GitLab ${what} OpenWaggle read.`)
}

export function addComment(api: GitlabApi, target: ChangeRequestTarget, body: string) {
  return restWrite(api, target, {
    method: 'POST',
    path: `${mergeRequestPath(target.repository, target.number)}/notes`,
    body: { body },
  })
}

export async function updateComment(
  api: GitlabApi,
  target: ChangeRequestTarget,
  input: ChangeRequestCommentUpdate,
) {
  const note = noteNumber(input.commentId)
  if (note === null) return foreignId('comment', input.commentId)
  return restWrite(api, target, {
    method: 'PUT',
    path: `${mergeRequestPath(target.repository, target.number)}/notes/${note}`,
    body: { body: input.body },
  })
}

export async function replyToThread(
  api: GitlabApi,
  target: ChangeRequestTarget,
  input: ChangeRequestThreadReply,
) {
  const discussion = discussionId(input.threadId)
  if (discussion === null) return foreignId('thread')
  return restWrite(api, target, {
    method: 'POST',
    path: `${mergeRequestPath(target.repository, target.number)}/discussions/${discussion}/notes`,
    body: { body: input.body },
  })
}

export async function setThreadResolved(
  api: GitlabApi,
  target: ChangeRequestTarget,
  input: ChangeRequestThreadResolution,
) {
  const discussion = discussionId(input.threadId)
  if (discussion === null) return foreignId('thread')
  return restWrite(api, target, {
    method: 'PUT',
    path: `${mergeRequestPath(target.repository, target.number)}/discussions/${discussion}`,
    body: { resolved: input.resolved },
  })
}

const IdReply = mergeRequestReply(Schema.Struct({ id: Schema.String }))

/** The global id of what a reaction is on: a note, or the request (its description). */
async function awardableOf(
  api: GitlabApi,
  target: ChangeRequestTarget,
  subjectId: string | undefined,
) {
  if (subjectId !== undefined) {
    return noteNumber(subjectId) === null
      ? foreignId('comment', subjectId)
      : { ok: true as const, value: subjectId }
  }
  const reply = await api.graphql({
    query: mergeRequestQuery('id'),
    variables: mergeRequestVariables(target),
    schema: IdReply,
  })
  if (!reply.ok) return reply
  const request = mergeRequestOf(target, reply.value)
  return request.ok ? { ok: true as const, value: request.value.id } : request
}

/** GitLab's sentences for an award already given, or one never given. */
const ALREADY = /already been taken|not awarded|has not/iu

export async function setReaction(
  api: GitlabApi,
  target: ChangeRequestTarget,
  input: ChangeRequestReactionInput,
) {
  const awardable = await awardableOf(api, target, input.subjectId)
  if (!awardable.ok) return awardable
  const field = input.reacted ? 'awardEmojiAdd' : 'awardEmojiRemove'
  return mutate(
    api,
    field,
    input.reacted ? 'AwardEmojiAddInput' : 'AwardEmojiRemoveInput',
    { awardableId: awardable.value, name: AWARD_NAMES[input.content] },
    (error) => ALREADY.test(error),
  )
}

const DraftState = Schema.Struct({ draft: Schema.Boolean })

/** The title to save: a draft's keeps GitLab's draft prefix, which the page does not show. */
async function titleToSave(api: GitlabApi, target: ChangeRequestTarget, title: string) {
  const read = onRequest(
    target,
    await api.rest({ path: mergeRequestPath(target.repository, target.number) }, DraftState),
  )
  if (!read.ok) return read
  return ok(read.value.draft ? draftTitle(title) : title)
}

/**
 * Title, description and target branch, in one call, after reading whether it is a draft when the
 * title changes. Saving overwrites what someone else saved.
 */
export async function updateMergeRequest(
  api: GitlabApi,
  target: ChangeRequestTarget,
  input: ChangeRequestUpdateInput,
) {
  const title = input.title === undefined ? null : await titleToSave(api, target, input.title)
  if (title !== null && !title.ok) return title
  return restWrite(api, target, {
    method: 'PUT',
    path: mergeRequestPath(target.repository, target.number),
    body: {
      ...(title === null ? {} : { title: title.value }),
      ...(input.body === undefined ? {} : { description: input.body }),
      ...(input.baseRef === undefined ? {} : { target_branch: input.baseRef }),
    },
  })
}
