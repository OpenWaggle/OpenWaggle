import { Schema, type SchemaType } from '@shared/schema'
import type {
  ChangeRequestComment,
  ChangeRequestCommentKind,
  ChangeRequestReviewThread,
  ChangeRequestTimelineEvent,
  ChangeRequestTimelineKind,
} from '@shared/types/change-request-conversation'
import { toReactions } from './gitlab-driver-reactions'
import {
  ACTOR,
  ActorSchema,
  connectionSchema,
  nodesOf,
  PAGE_INFO,
  PageInfoSchema,
  toActor,
} from './gitlab-driver-schemas'
import { systemLine } from './gitlab-driver-system-text'
import { httpsLink } from '../change-request-driver-support'

/*
 * GitLab discussions as the contract's activity. A system note is a timeline event; a single
 * comment that is not a thread is conversation; anything resolvable, with a diff position or with
 * replies is a thread. An overview thread (no position) has a null path, as the contract allows.
 */

/** Notes read per discussion; a longer thread is marked truncated. */
export const NOTES_PER_DISCUSSION = 100

const NOTE = `id body system createdAt lastEditedAt url
  author { ${ACTOR} }
  systemNoteMetadata { action }
  userPermissions { adminNote createNote resolveNote }
  awardEmoji { nodes { name user { username } } }
  position { newPath oldPath newLine oldLine diffRefs { headSha } }`

export const DISCUSSIONS = `discussions(first: $first, after: $after) {
  ${PAGE_INFO}
  nodes {
    id resolvable resolved
    notes(first: ${NOTES_PER_DISCUSSION}) { pageInfo { hasNextPage } nodes { ${NOTE} } }
  }
}`

const NoteSchema = Schema.Struct({
  id: Schema.String,
  body: Schema.String,
  system: Schema.Boolean,
  createdAt: Schema.String,
  lastEditedAt: Schema.NullOr(Schema.String),
  url: Schema.NullOr(Schema.String),
  author: Schema.NullOr(ActorSchema),
  systemNoteMetadata: Schema.NullOr(Schema.Struct({ action: Schema.NullOr(Schema.String) })),
  userPermissions: Schema.Struct({
    adminNote: Schema.Boolean,
    createNote: Schema.Boolean,
    resolveNote: Schema.Boolean,
  }),
  awardEmoji: Schema.NullOr(
    connectionSchema(
      Schema.Struct({
        name: Schema.String,
        user: Schema.NullOr(Schema.Struct({ username: Schema.String })),
      }),
    ),
  ),
  position: Schema.NullOr(
    Schema.Struct({
      newPath: Schema.NullOr(Schema.String),
      oldPath: Schema.NullOr(Schema.String),
      newLine: Schema.NullOr(Schema.Number),
      oldLine: Schema.NullOr(Schema.Number),
      diffRefs: Schema.Struct({ headSha: Schema.String }),
    }),
  ),
})

const DiscussionSchema = Schema.Struct({
  id: Schema.String,
  resolvable: Schema.Boolean,
  resolved: Schema.Boolean,
  notes: Schema.Struct({
    pageInfo: Schema.Struct({ hasNextPage: Schema.Boolean }),
    ...connectionSchema(NoteSchema).fields,
  }),
})

export const DiscussionsSchema = Schema.Struct({
  pageInfo: PageInfoSchema,
  ...connectionSchema(DiscussionSchema).fields,
})

type GitlabNote = SchemaType<typeof NoteSchema>
export type GitlabDiscussion = SchemaType<typeof DiscussionSchema>

/** What every mapping needs besides the discussion. */
export interface ActivityScope {
  readonly host: string
  readonly viewer: string | null
  /** The request's current head; a thread written on another head is outdated. */
  readonly headCommit: string | null
}

function toComment(scope: ActivityScope, note: GitlabNote, kind: ChangeRequestCommentKind) {
  const edited = note.lastEditedAt !== null && note.lastEditedAt !== note.createdAt
  const comment: ChangeRequestComment = {
    id: note.id,
    kind,
    author: toActor(scope.host, note.author),
    body: note.body,
    createdAt: note.createdAt,
    editedAt: edited ? note.lastEditedAt : null,
    url: httpsLink(note.url),
    reactions: toReactions(nodesOf(note.awardEmoji), scope.viewer),
    viewerCanEdit: note.userPermissions.adminNote,
  }
  return comment
}

const ACTION_KINDS: ReadonlyMap<string, ChangeRequestTimelineKind> = new Map([
  ['commit', 'committed'],
  ['merge', 'merged'],
  ['merged', 'merged'],
  ['closed', 'closed'],
  ['reopened', 'reopened'],
  ['reviewer', 'review-requested'],
])

/** GitLab writes one action for several events; its first line tells them apart. */
function timelineKind(action: string | null, line: string) {
  if (/force-push/iu.test(line)) return 'force-pushed'
  if (action === 'label') return line.startsWith('removed') ? 'unlabeled' : 'labeled'
  if (action === 'title' && /as \*{0,2}draft/iu.test(line)) return 'draft'
  if (action === 'title' && /as \*{0,2}ready/iu.test(line)) return 'ready'
  if (action === 'title') return 'renamed'
  if (action === 'branch' && line.includes('target branch')) return 'base-changed'
  if (action === 'reviewer' && !line.startsWith('requested review')) return 'other'
  const kind: ChangeRequestTimelineKind =
    (action === null ? null : ACTION_KINDS.get(action)) ?? 'other'
  return kind
}

function toEvent(scope: ActivityScope, note: GitlabNote) {
  const line = systemLine(note.body)
  const event: ChangeRequestTimelineEvent = {
    id: note.id,
    kind: timelineKind(note.systemNoteMetadata?.action ?? null, line),
    actor: toActor(scope.host, note.author),
    createdAt: note.createdAt,
    text: line === '' ? null : line,
  }
  return event
}

type GitlabPosition = NonNullable<GitlabNote['position']>

/** Where a diff thread sits: the new side's line, or the old side's for a removed line. */
function placeOf(position: GitlabPosition | null) {
  if (position === null) return { path: null, line: null, side: 'right' as const }
  const left = position.newLine === null && position.oldLine !== null
  return {
    path: position.newPath ?? position.oldPath,
    line: position.newLine ?? position.oldLine,
    side: left ? ('left' as const) : ('right' as const),
  }
}

function isOutdated(scope: ActivityScope, position: GitlabPosition | null) {
  return (
    position !== null && scope.headCommit !== null && position.diffRefs.headSha !== scope.headCommit
  )
}

function toThread(
  scope: ActivityScope,
  discussion: GitlabDiscussion,
  notes: readonly GitlabNote[],
) {
  const position = notes[0]?.position ?? null
  const thread: ChangeRequestReviewThread = {
    id: discussion.id,
    ...placeOf(position),
    resolved: discussion.resolved,
    outdated: isOutdated(scope, position),
    comments: notes.map((note) => toComment(scope, note, 'review-comment')),
    ...(discussion.notes.pageInfo.hasNextPage ? { truncated: true } : {}),
    // GitLab resolves a thread for whoever may resolve its first note (`can_resolve_discussion?`);
    // the thread's own `userPermissions` came only in 17.11.
    viewerCanResolve: discussion.resolvable && (notes[0]?.userPermissions.resolveNote ?? false),
    viewerCanReply: notes[0]?.userPermissions.createNote ?? false,
  }
  return thread
}

export type ActivityEntry =
  | { readonly kind: 'comment'; readonly comment: ChangeRequestComment }
  | { readonly kind: 'thread'; readonly thread: ChangeRequestReviewThread }
  | { readonly kind: 'events'; readonly events: readonly ChangeRequestTimelineEvent[] }

export function toEntry(scope: ActivityScope, discussion: GitlabDiscussion) {
  const notes = nodesOf(discussion.notes)
  const first = notes[0]
  if (first === undefined) return null
  if (first.system) {
    const entry: ActivityEntry = {
      kind: 'events',
      events: notes.map((note) => toEvent(scope, note)),
    }
    return entry
  }
  // A diff thread holds GitLab's own notes too ("changed this line in version 7 of the diff"),
  // by whoever pushed: they are no one's comment, and GitLab puts one note in several threads.
  const said = notes.filter((note) => !note.system)
  const single = said.length === 1 && !discussion.resolvable && first.position === null
  const entry: ActivityEntry = single
    ? { kind: 'comment', comment: toComment(scope, first, 'comment') }
    : { kind: 'thread', thread: toThread(scope, discussion, said) }
  return entry
}
