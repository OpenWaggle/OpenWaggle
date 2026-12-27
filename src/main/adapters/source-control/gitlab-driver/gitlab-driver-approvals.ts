import { Schema, type SchemaType } from '@shared/schema'
import type {
  ChangeRequestActivity,
  ChangeRequestComment,
} from '@shared/types/change-request-conversation'
import type { GitlabDiscussion } from './gitlab-driver-activity-map'
import { ACTOR, ActorSchema, connectionSchema, nodesOf, toActor } from './gitlab-driver-schemas'

/*
 * A merge request's approvals as reviews of its activity, the way the window and the pull request
 * tools read a GitHub approval. GitLab keeps approvals apart from its discussions: `approvedBy`
 * names who approves now, and an `approved` system note says when. Each approver in `approvedBy`
 * is one review, at the time of their newest `approved` note, which then leaves the timeline so
 * the approval shows once. An approver without such a note (one not read, past the pages the
 * activity reads) is placed at the request's `updatedAt`, the latest time the approval can have.
 * A revoked approval is not in `approvedBy`, so it makes no review; its notes stay as history.
 */

/** The merge request's fields the approvals need, read with its discussions. */
export const APPROVALS = `updatedAt approvedBy { nodes { ${ACTOR} } }`

export const ApprovalsSchema = Schema.Struct({
  updatedAt: Schema.String,
  approvedBy: Schema.NullOr(connectionSchema(ActorSchema)),
})

export type GitlabApprovals = SchemaType<typeof ApprovalsSchema>

/** An approval review's id: one per approver, never a note's, so no edit or reaction reaches GitLab. */
const APPROVAL_ID = 'gitlab-approval:'

/** Whether `id` is one of the approval reviews this module gives out. */
export function isApprovalId(id: string) {
  return id.startsWith(APPROVAL_ID)
}

export interface ApprovalNote {
  readonly id: string
  readonly username: string
  readonly createdAt: string
  readonly url: string | null
}

/** The `approved` system notes of some discussions. */
export function approvalNotes(discussions: readonly GitlabDiscussion[]) {
  return discussions.flatMap((discussion) =>
    nodesOf(discussion.notes).flatMap((note) => {
      const approval = note.system && note.systemNoteMetadata?.action === 'approved'
      if (!approval || note.author === null) return []
      const value: ApprovalNote = {
        id: note.id,
        username: note.author.username,
        createdAt: note.createdAt,
        url: note.url,
      }
      return [value]
    }),
  )
}

function newestNote(notes: readonly ApprovalNote[], username: string) {
  let newest: ApprovalNote | null = null
  for (const note of notes) {
    if (note.username !== username) continue
    if (newest === null || Date.parse(note.createdAt) > Date.parse(newest.createdAt)) newest = note
  }
  return newest
}

export function withApprovals(
  activity: ChangeRequestActivity,
  input: {
    readonly host: string
    readonly approvals: GitlabApprovals
    readonly notes: readonly ApprovalNote[]
  },
) {
  const placed = new Set<string>()
  const reviews = nodesOf(input.approvals.approvedBy).map((approver) => {
    const note = newestNote(input.notes, approver.username)
    if (note !== null) placed.add(note.id)
    const review: ChangeRequestComment = {
      id: `${APPROVAL_ID}${approver.username}`,
      kind: 'review',
      author: toActor(input.host, approver),
      body: '',
      createdAt: note?.createdAt ?? input.approvals.updatedAt,
      editedAt: null,
      url: note?.url ?? null,
      reviewVerdict: 'approve',
      viewerCanEdit: false,
    }
    return review
  })
  if (reviews.length === 0) return activity
  const value: ChangeRequestActivity = {
    ...activity,
    conversation: [...activity.conversation, ...reviews].toSorted(
      (left, right) => Date.parse(left.createdAt) - Date.parse(right.createdAt),
    ),
    timeline: activity.timeline.filter((event) => !placed.has(event.id)),
  }
  return value
}
