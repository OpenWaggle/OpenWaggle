import type { IssuePageDetail } from '@shared/types/issue-page'
import { useQueryClient } from '@tanstack/react-query'
import { ArrowLeft, TriangleAlert } from 'lucide-react'
import { refreshIssuesPage, useIssueDetail, useIssueLinkedSessions } from '@/queries/issue-page'
import { Button } from '@/shared/ui/Button'
import { issueKeyOf } from '../lib/issue-presentation'
import { IssueBodyCard } from './IssueBodyCard'
import { IssueCommentsTimeline } from './IssueCommentsTimeline'
import { IssueDetailHeader } from './IssueDetailHeader'

function IssueDetailSkeleton() {
  return (
    <div aria-busy="true" className="flex min-h-0 flex-1 flex-col">
      <output aria-live="polite" className="sr-only">
        Loading issue…
      </output>
      <div className="shrink-0 space-y-2.5 border-b border-border px-4 pt-3.5 pb-3">
        <div className="h-5 w-3/4 animate-pulse rounded bg-bg-hover motion-reduce:animate-none" />
        <div className="h-4 w-1/2 animate-pulse rounded bg-bg-hover motion-reduce:animate-none" />
        <div className="h-4 w-1/3 animate-pulse rounded bg-bg-hover motion-reduce:animate-none" />
      </div>
      <div className="space-y-3 p-4">
        <div className="h-28 animate-pulse rounded-lg bg-bg-card motion-reduce:animate-none" />
        <div className="h-20 animate-pulse rounded-lg bg-bg-card motion-reduce:animate-none" />
      </div>
    </div>
  )
}

function IssueDetailFailure({
  url,
  message,
  onClose,
}: {
  readonly url: string
  readonly message: string
  readonly onClose: () => void
}) {
  const queryClient = useQueryClient()
  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="flex h-12 shrink-0 items-center border-b border-border px-3">
        <Button
          variant="ghost"
          size="icon-sm"
          aria-label="Back to issues"
          title="Back to issues"
          onClick={onClose}
        >
          <ArrowLeft className="size-4" aria-hidden="true" />
        </Button>
      </div>
      <div className="flex flex-1 flex-col items-center justify-center gap-2 p-8 text-center">
        <TriangleAlert aria-hidden="true" className="size-6 text-text-tertiary" />
        <p className="text-sm font-medium text-text-primary">Could not load this issue</p>
        <p className="max-w-sm text-xs break-words text-text-tertiary">{message}</p>
        <Button
          variant="secondary"
          size="sm"
          className="mt-2"
          onClick={() => void refreshIssuesPage(queryClient, url)}
        >
          Try again
        </Button>
      </div>
    </div>
  )
}

function LoadedIssueDetail({
  page,
  listHidden,
  onClose,
  onToggleList,
}: {
  readonly page: IssuePageDetail
  readonly listHidden: boolean
  readonly onClose: () => void
  readonly onToggleList: (() => void) | null
}) {
  const key = issueKeyOf(page.detail)
  const linkedByKey = useIssueLinkedSessions([key])
  const linked = linkedByKey[key] ?? []

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <IssueDetailHeader
        page={page}
        linked={linked}
        listHidden={listHidden}
        onClose={onClose}
        onToggleList={onToggleList}
      />
      <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain p-4">
        <div className="mx-auto flex max-w-3xl flex-col gap-3">
          <IssueBodyCard page={page} />
          <IssueCommentsTimeline page={page} />
        </div>
      </div>
    </div>
  )
}

export function IssueDetail({
  url,
  listHidden,
  onClose,
  onToggleList,
}: {
  readonly url: string
  readonly listHidden: boolean
  readonly onClose: () => void
  readonly onToggleList: (() => void) | null
}) {
  const { outcome, error } = useIssueDetail(url)

  if (outcome === null) {
    if (error !== null && error !== undefined) {
      return <IssueDetailFailure url={url} message={error.message} onClose={onClose} />
    }
    return <IssueDetailSkeleton />
  }

  if (!outcome.ok) {
    return <IssueDetailFailure url={url} message={outcome.message} onClose={onClose} />
  }

  return (
    <LoadedIssueDetail
      page={outcome.value}
      listHidden={listHidden}
      onClose={onClose}
      onToggleList={onToggleList}
    />
  )
}
