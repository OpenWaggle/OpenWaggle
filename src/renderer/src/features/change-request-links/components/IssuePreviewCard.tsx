import type { IssueDetail, IssueState, IssueStateReason } from '@shared/types/issue-tracker'
import type { LinkedIssue, LinkedIssueIdentity } from '@shared/types/linked-issue'
import { isKnownIssueHost } from '@shared/utils/issue-url'
import { queryOptions, useQuery } from '@tanstack/react-query'
import { CheckCircle2, CircleDot, Link2, MessageSquare, User } from 'lucide-react'
import { issueQueryKeys } from '@/queries/linked-issue-keys'
import { cn } from '@/shared/lib/cn'
import { api } from '@/shared/lib/ipc'

const ISSUE_PREVIEW_STALE_MS = 30_000
const MAX_PREVIEW_LABELS = 5

function issuePreviewDetailQueryOptions(url: string, enabled: boolean) {
  return queryOptions({
    queryKey: issueQueryKeys.issueDetail(url),
    queryFn: () => api.readIssue({ url }, 'detail'),
    staleTime: ISSUE_PREVIEW_STALE_MS,
    enabled,
  })
}

function repositoryLabel(host: string | null, repository: string | null) {
  if (host === null || isKnownIssueHost(host) !== null) return repository
  return repository === null ? host : `${host}/${repository}`
}

function previewVisual(
  plainLink: boolean,
  state: IssueState | null,
  stateReason: IssueStateReason,
) {
  if (plainLink) return { Icon: Link2, tone: 'text-text-tertiary', stateLabel: null }
  if (state === 'closed') {
    return {
      Icon: CheckCircle2,
      tone: stateReason === 'not-planned' ? 'text-neutral' : 'text-review',
      stateLabel: 'Closed',
    }
  }
  if (state === 'open') return { Icon: CircleDot, tone: 'text-success', stateLabel: 'Open' }
  return { Icon: CircleDot, tone: 'text-text-tertiary', stateLabel: null }
}

function snapshotPreviewFields(snapshot: LinkedIssue['snapshot']) {
  if (snapshot === null) {
    return {
      state: null,
      stateReason: null,
      title: null,
      labels: [],
      author: null,
      commentCount: null,
    }
  }
  return {
    state: snapshot.state,
    stateReason: snapshot.stateReason,
    title: snapshot.title,
    labels: snapshot.labels,
    author: null,
    commentCount: snapshot.commentCount,
  }
}

function resolvedPreviewFields(linkedIssue: LinkedIssue | null, detail: IssueDetail | null) {
  if (detail !== null) {
    return {
      state: detail.state,
      stateReason: detail.stateReason,
      title: detail.title,
      labels: detail.labels,
      author: detail.author?.login ?? null,
      commentCount: detail.commentCount,
    }
  }
  return snapshotPreviewFields(linkedIssue?.snapshot ?? null)
}

function describeIssuePreview(
  identity: LinkedIssueIdentity,
  linkedIssue: LinkedIssue | null,
  detail: IssueDetail | null,
) {
  const fields = resolvedPreviewFields(linkedIssue, detail)
  const repo =
    identity.owner !== null && identity.repository !== null
      ? `${identity.owner}/${identity.repository}`
      : null
  const repoText = repositoryLabel(identity.host, repo)
  const visual = previewVisual(identity.number === null, fields.state, fields.stateReason)
  return { ...visual, ...fields, repoText }
}

function IssuePreviewLabels({ labels }: { readonly labels: readonly { readonly name: string }[] }) {
  if (labels.length === 0) return null
  return (
    <div className="mt-1.5 flex flex-wrap gap-1">
      {labels.slice(0, MAX_PREVIEW_LABELS).map((label) => (
        <span
          key={label.name}
          className="rounded-full border border-border px-1.5 py-0.5 text-xs text-text-secondary"
        >
          {label.name}
        </span>
      ))}
    </div>
  )
}

function IssuePreviewFooter({
  author,
  commentCount,
}: {
  readonly author: string | null
  readonly commentCount: number | null
}) {
  if (author === null && commentCount === null) return null
  const countText = commentCount === 1 ? '1 comment' : `${String(commentCount)} comments`
  return (
    <div className="mt-2 flex items-center gap-3 text-xs text-text-tertiary">
      {author === null ? null : (
        <span className="inline-flex items-center gap-1">
          <User aria-hidden="true" className="size-3 shrink-0" />
          {author}
        </span>
      )}
      {commentCount === null ? null : (
        <span className="inline-flex items-center gap-1">
          <MessageSquare aria-hidden="true" className="size-3 shrink-0" />
          {countText}
        </span>
      )}
    </div>
  )
}

function fallbackPreviewText(linked: boolean, canLink: boolean) {
  if (linked) return 'Linked to this session.'
  return canLink
    ? 'Not linked to this session. Right-click to link it.'
    : 'Not linked to this session.'
}

export function IssuePreviewCard({
  identity,
  linkedIssue,
  canLink,
}: {
  readonly identity: LinkedIssueIdentity
  readonly linkedIssue: LinkedIssue | null
  readonly canLink: boolean
}) {
  const detailQuery = useQuery(
    issuePreviewDetailQueryOptions(identity.url, identity.number !== null && 'readIssue' in api),
  )
  const detail =
    detailQuery.data?.section === 'detail' && detailQuery.data.outcome.ok
      ? detailQuery.data.outcome.value.detail
      : null
  const view = describeIssuePreview(identity, linkedIssue, detail)
  const { Icon } = view

  return (
    <div data-qa="issue-link-preview" className="min-w-0">
      <div className="flex min-w-0 items-center gap-1.5 text-xs text-text-tertiary">
        <Icon aria-hidden="true" className={cn('size-3.5 shrink-0', view.tone)} />
        {view.repoText === null ? null : (
          <span className="min-w-0 truncate" title={view.repoText}>
            {view.repoText}
          </span>
        )}
        {identity.number === null ? null : (
          <span className="shrink-0">#{String(identity.number)}</span>
        )}
        {view.stateLabel === null ? null : (
          <>
            <span aria-hidden="true">·</span>
            <span className={cn('shrink-0', view.tone)}>{view.stateLabel}</span>
          </>
        )}
      </div>
      {view.title === null ? (
        <p className="mt-1 text-xs text-text-secondary">
          {fallbackPreviewText(linkedIssue !== null, canLink)}
        </p>
      ) : (
        <p className="mt-1 line-clamp-3 text-sm font-medium leading-snug break-words text-text-primary">
          {view.title}
        </p>
      )}
      <IssuePreviewLabels labels={view.labels} />
      <IssuePreviewFooter author={view.author} commentCount={view.commentCount} />
    </div>
  )
}
