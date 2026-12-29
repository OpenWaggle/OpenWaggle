import { Schema } from '@shared/schema'
import type { IssueRepositoryTarget, IssueTarget } from '@shared/types/issue-tracker'
import type {
  IssueAssigneesInput,
  IssueCommentUpdateInput,
  IssueCreateInput,
  IssueLabelsInput,
  IssueReactionInput,
  IssueSetStateInput,
  IssueUpdateInput,
} from '../../../ports/issue-tracker-driver'
import { type GitlabApi, projectSegment } from './gitlab-api-client'
import { ok } from './gitlab-driver-context'
import { readViewer } from './gitlab-driver-reads'
import {
  GitlabIssueSchema,
  mapGitlabIssueDetail,
  mapGitlabIssueSummary,
} from './gitlab-issue-driver-reads'

const UserIdSchema = Schema.Struct({ id: Schema.Number, username: Schema.String })
const AwardEmojiSchema = Schema.Struct({
  id: Schema.Number,
  name: Schema.String,
  user: Schema.optionalKey(Schema.Struct({ username: Schema.String })),
})

async function resolveGitlabUserIds(api: GitlabApi, usernames: readonly string[]) {
  const ids: number[] = []
  for (const username of usernames) {
    const reply = await api.rest({ path: 'users', query: { username } }, Schema.Array(UserIdSchema))
    if (!reply.ok) return reply
    const found = reply.value.find((user) => user.username.toLowerCase() === username.toLowerCase())
    if (found !== undefined) ids.push(found.id)
  }
  return ok(ids)
}

export async function createGitlabIssue(
  api: GitlabApi,
  target: IssueRepositoryTarget,
  input: IssueCreateInput,
) {
  let assigneeIds: number[] | undefined
  if (input.assignees && input.assignees.length > 0) {
    const resolved = await resolveGitlabUserIds(api, input.assignees)
    if (!resolved.ok) return resolved
    assigneeIds = resolved.value
  }
  const reply = await api.rest(
    {
      method: 'POST',
      path: `${projectSegment(target)}/issues`,
      body: {
        title: input.title,
        ...(input.body === undefined ? {} : { description: input.body }),
        ...(input.labels && input.labels.length > 0 ? { labels: input.labels.join(',') } : {}),
        ...(assigneeIds === undefined ? {} : { assignee_ids: assigneeIds }),
      },
    },
    GitlabIssueSchema,
  )
  if (!reply.ok) return reply
  return ok(mapGitlabIssueSummary(api.host, `${target.owner}/${target.repository}`, reply.value))
}

export async function updateGitlabIssue(
  api: GitlabApi,
  target: IssueTarget,
  input: IssueUpdateInput,
) {
  const reply = await api.rest(
    {
      method: 'PUT',
      path: `${projectSegment(target)}/issues/${target.number}`,
      body: {
        ...(input.title === undefined ? {} : { title: input.title }),
        ...(input.body === undefined ? {} : { description: input.body }),
      },
    },
    GitlabIssueSchema,
  )
  if (!reply.ok) return reply
  return ok(mapGitlabIssueDetail(api.host, `${target.owner}/${target.repository}`, reply.value))
}

export async function setGitlabIssueState(
  api: GitlabApi,
  target: IssueTarget,
  input: IssueSetStateInput,
) {
  const reply = await api.rest(
    {
      method: 'PUT',
      path: `${projectSegment(target)}/issues/${target.number}`,
      body: { state_event: input.state === 'closed' ? 'close' : 'reopen' },
    },
    GitlabIssueSchema,
  )
  if (!reply.ok) return reply
  return ok(mapGitlabIssueDetail(api.host, `${target.owner}/${target.repository}`, reply.value))
}

export async function commentGitlabIssue(api: GitlabApi, target: IssueTarget, body: string) {
  const reply = await api.rest(
    {
      method: 'POST',
      path: `${projectSegment(target)}/issues/${target.number}/notes`,
      body: { body },
    },
    Schema.Unknown,
  )
  return reply.ok ? ok(null) : reply
}

export async function updateGitlabIssueComment(
  api: GitlabApi,
  target: IssueTarget,
  input: IssueCommentUpdateInput,
) {
  const reply = await api.rest(
    {
      method: 'PUT',
      path: `${projectSegment(target)}/issues/${target.number}/notes/${encodeURIComponent(input.commentId)}`,
      body: { body: input.body },
    },
    Schema.Unknown,
  )
  return reply.ok ? ok(null) : reply
}

export async function setGitlabIssueLabels(
  api: GitlabApi,
  target: IssueTarget,
  input: IssueLabelsInput,
) {
  if (input.labels.length === 0) return ok(null)
  const key = input.applied ? 'add_labels' : 'remove_labels'
  const reply = await api.rest(
    {
      method: 'PUT',
      path: `${projectSegment(target)}/issues/${target.number}`,
      body: { [key]: input.labels.join(',') },
    },
    Schema.Unknown,
  )
  return reply.ok ? ok(null) : reply
}

export async function setGitlabIssueAssignees(
  api: GitlabApi,
  target: IssueTarget,
  input: IssueAssigneesInput,
) {
  const current = await api.rest(
    { path: `${projectSegment(target)}/issues/${target.number}` },
    GitlabIssueSchema,
  )
  if (!current.ok) return current
  const existing = (current.value.assignees ?? [])
    .filter((entry): entry is NonNullable<typeof entry> => entry !== null)
    .map((entry) => entry.username)
  const targetLower = new Set(input.assignees.map((u) => u.toLowerCase()))
  const nextUsernames = input.assigned
    ? [...new Set([...existing, ...input.assignees])]
    : existing.filter((u) => !targetLower.has(u.toLowerCase()))
  const ids = await resolveGitlabUserIds(api, nextUsernames)
  if (!ids.ok) return ids
  const reply = await api.rest(
    {
      method: 'PUT',
      path: `${projectSegment(target)}/issues/${target.number}`,
      body: { assignee_ids: ids.value },
    },
    Schema.Unknown,
  )
  return reply.ok ? ok(null) : reply
}

const GITLAB_EMOJI: Readonly<Record<IssueReactionInput['content'], string>> = {
  'thumbs-up': 'thumbsup',
  'thumbs-down': 'thumbsdown',
  laugh: 'smile',
  hooray: 'tada',
  confused: 'confused',
  heart: 'heart',
  rocket: 'rocket',
  eyes: 'eyes',
}

export async function setGitlabIssueReaction(
  api: GitlabApi,
  target: IssueTarget,
  input: IssueReactionInput,
) {
  const basePath =
    input.subjectId === undefined
      ? `${projectSegment(target)}/issues/${target.number}/award_emoji`
      : `${projectSegment(target)}/issues/${target.number}/notes/${encodeURIComponent(input.subjectId)}/award_emoji`
  const emojiName = GITLAB_EMOJI[input.content]
  if (input.reacted) {
    const reply = await api.rest(
      { method: 'POST', path: basePath, body: { name: emojiName } },
      Schema.Unknown,
    )
    return reply.ok ? ok(null) : reply
  }
  const viewer = await readViewer(api)
  if (!viewer.ok) return viewer
  const existing = await api.rest({ path: basePath }, Schema.Array(AwardEmojiSchema))
  if (!existing.ok) return existing
  const viewerLower = viewer.value.login.toLowerCase()
  const match = existing.value.find(
    (entry) => entry.name === emojiName && entry.user?.username.toLowerCase() === viewerLower,
  )
  if (match === undefined) return ok(null)
  const removed = await api.rest(
    { method: 'DELETE', path: `${basePath}/${match.id}` },
    Schema.Unknown,
  )
  return removed.ok ? ok(null) : removed
}
