import { Schema, type SchemaType } from '@shared/schema'
import type {
  ChangeRequestActivity,
  ChangeRequestComment,
} from '@shared/types/change-request-conversation'
import type { ChangeRequestReviewVerdict } from '@shared/types/change-request-hosted'
import type { GitlabDiscussion } from './gitlab-driver-activity-map'
import {
  ACTOR,
  ActorSchema,
  connectionSchema,
  type GitlabActor,
  nodesOf,
  toActor,
} from './gitlab-driver-schemas'
import { httpsLink } from '../change-request-driver-support'

/*
 * Where each reviewer stands, as reviews of the activity, the way the window's Reviewers row and
 * the pull request tools read a GitHub review. GitLab keeps this apart from its discussions:
 *
 * - `approvedBy` names who approves now: one review with the approve verdict each.
 * - A reviewer whose review state is REQUESTED_CHANGES: one review with the request-changes
 *   verdict; REVIEWED (reviewed without approving): one with the comment verdict.
 * - Any other state (UNREVIEWED after a request or a new request, REVIEW_STARTED, UNAPPROVED)
 *   makes no review: the detail lists that reviewer as requested. A revoked approval is not in
 *   `approvedBy`, so it makes no review either.
 *
 * Each review is placed at the reviewer's newest system note of its kind, matched by the note's
 * own author and `systemNoteMetadata.action`: `approved`, `requested_changes` or `reviewed`, the
 * actions GitLab's SystemNotes::MergeRequestsService writes (checked December 2026). A GitLab
 * older than those notes, or a note past the pages the activity reads, leaves the review at the
 * request's `updatedAt`, the latest time it can have. An approval or a change request replaces
 * its note's timeline event; a comment review has no text of its own, so its "left review
 * comments" event stays where it is.
 */

/** The merge request's fields the reviews need, read with its discussions. */
export const VERDICTS = `updatedAt approvedBy { nodes { ${ACTOR} } }
  reviewers { nodes { ${ACTOR} mergeRequestInteraction { reviewState } } }`

const ReviewerSchema = Schema.Struct({
  ...ActorSchema.fields,
  mergeRequestInteraction: Schema.NullOr(
    Schema.Struct({ reviewState: Schema.NullOr(Schema.String) }),
  ),
})

export const VerdictsSchema = Schema.Struct({
  updatedAt: Schema.String,
  approvedBy: Schema.NullOr(connectionSchema(ActorSchema)),
  reviewers: Schema.NullOr(connectionSchema(ReviewerSchema)),
})

export type GitlabVerdicts = SchemaType<typeof VerdictsSchema>

interface VerdictKind {
  readonly verdict: ChangeRequestReviewVerdict
  readonly action: string
  /**
   * The id's prefix: no edit or reaction of a review reaches GitLab, which has no such note. The
   * entry says so (`viewerCanEdit`, `viewerCanReact`); a caller that asks anyway gets `refusal`.
   */
  readonly idPrefix: string
  readonly refusal: string
  /** The review replaces its note's timeline event. */
  readonly replacesNote: boolean
}

const APPROVAL: VerdictKind = {
  verdict: 'approve',
  action: 'approved',
  idPrefix: 'gitlab-approval:',
  refusal: 'A GitLab approval cannot be edited or reacted to.',
  replacesNote: true,
}

const REVIEW_STATES: ReadonlyMap<string, VerdictKind> = new Map([
  [
    'REQUESTED_CHANGES',
    {
      verdict: 'request-changes',
      action: 'requested_changes',
      idPrefix: 'gitlab-changes-requested:',
      refusal: 'A GitLab change request cannot be edited or reacted to.',
      replacesNote: true,
    },
  ],
  [
    'REVIEWED',
    {
      verdict: 'comment',
      action: 'reviewed',
      idPrefix: 'gitlab-reviewed:',
      refusal: 'A GitLab review cannot be edited or reacted to.',
      replacesNote: false,
    },
  ],
])

const KINDS = [APPROVAL, ...REVIEW_STATES.values()]

/** Why `id`, one of the reviews this module gives out, takes no edit or reaction; else null. */
export function verdictRefusal(id: string) {
  return KINDS.find((kind) => id.startsWith(kind.idPrefix))?.refusal ?? null
}

export interface VerdictNote {
  readonly id: string
  readonly action: string
  readonly username: string
  readonly createdAt: string
  readonly url: string | null
}

const ACTIONS = new Set(KINDS.map((kind) => kind.action))

/** The system notes of some discussions that say when a reviewer approved or reviewed. */
export function verdictNotes(discussions: readonly GitlabDiscussion[]) {
  return discussions.flatMap((discussion) =>
    nodesOf(discussion.notes).flatMap((note) => {
      const action = note.system ? (note.systemNoteMetadata?.action ?? null) : null
      if (action === null || !ACTIONS.has(action) || note.author === null) return []
      const value: VerdictNote = {
        id: note.id,
        action,
        username: note.author.username,
        createdAt: note.createdAt,
        url: httpsLink(note.url),
      }
      return [value]
    }),
  )
}

function newestNote(notes: readonly VerdictNote[], username: string, action: string) {
  let newest: VerdictNote | null = null
  for (const note of notes) {
    if (note.username !== username || note.action !== action) continue
    if (newest === null || Date.parse(note.createdAt) > Date.parse(newest.createdAt)) newest = note
  }
  return newest
}

/** Each reviewer with where they stand: approvers first, then the review states. */
function standings(verdicts: GitlabVerdicts) {
  const approvers = nodesOf(verdicts.approvedBy)
  const approving = new Set(approvers.map((approver) => approver.username))
  const result: { readonly person: GitlabActor; readonly kind: VerdictKind }[] = approvers.map(
    (person) => ({ person, kind: APPROVAL }),
  )
  for (const reviewer of nodesOf(verdicts.reviewers)) {
    const state = reviewer.mergeRequestInteraction?.reviewState ?? null
    const kind = state === null ? undefined : REVIEW_STATES.get(state)
    if (kind !== undefined && !approving.has(reviewer.username)) {
      result.push({ person: reviewer, kind })
    }
  }
  return result
}

export function withVerdicts(
  activity: ChangeRequestActivity,
  input: {
    readonly host: string
    readonly verdicts: GitlabVerdicts
    readonly notes: readonly VerdictNote[]
  },
) {
  const replaced = new Set<string>()
  const reviews = standings(input.verdicts).map(({ person, kind }) => {
    const note = newestNote(input.notes, person.username, kind.action)
    if (note !== null && kind.replacesNote) replaced.add(note.id)
    const review: ChangeRequestComment = {
      id: `${kind.idPrefix}${person.username}`,
      kind: 'review',
      author: toActor(input.host, person),
      body: '',
      createdAt: note?.createdAt ?? input.verdicts.updatedAt,
      editedAt: null,
      url: httpsLink(note?.url),
      reviewVerdict: kind.verdict,
      viewerCanEdit: false,
      viewerCanReact: false,
    }
    return review
  })
  if (reviews.length === 0) return activity
  const value: ChangeRequestActivity = {
    ...activity,
    conversation: [...activity.conversation, ...reviews].toSorted(
      (left, right) => Date.parse(left.createdAt) - Date.parse(right.createdAt),
    ),
    timeline: activity.timeline.filter((event) => !replaced.has(event.id)),
  }
  return value
}
