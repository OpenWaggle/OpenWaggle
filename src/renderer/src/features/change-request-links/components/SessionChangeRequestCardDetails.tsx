import type { LinkedChangeRequestGlyph } from '@shared/types/linked-change-request'
import { CircleCheck, CircleDashed, CircleX, Eye, MessageSquare } from 'lucide-react'
import type { ReactNode } from 'react'
import type { LinkedChangeRequestView } from '@/queries/linked-change-request-view'

function count(value: number, one: string, many: string) {
  return `${String(value)} ${value === 1 ? one : many}`
}

function DetailLine({
  icon,
  children,
  title,
}: {
  readonly icon: ReactNode
  readonly children: ReactNode
  readonly title?: string
}) {
  return (
    <p className="flex min-w-0 items-start gap-1.5 text-xs text-text-secondary" title={title}>
      <span aria-hidden="true" className="mt-0.5 flex shrink-0">
        {icon}
      </span>
      <span className="line-clamp-2 min-w-0 break-words">{children}</span>
    </p>
  )
}

/** Failed checks, with their names once the Session's full links arrived (the summary counts). */
function FailedChecksLine({
  failed,
  checks,
}: {
  readonly failed: number
  readonly checks: LinkedChangeRequestView['checks'] | null
}) {
  const names = checks?.failedNames ?? []
  const total = checks === null ? null : checks.failed + checks.passed + checks.pending
  const lead =
    total === null
      ? `${count(failed, 'check', 'checks')} failed`
      : `${String(failed)} of ${count(total, 'check', 'checks')} failed`
  const all = names.join(', ')
  return (
    <DetailLine
      icon={<CircleX className="size-3 text-error-text" />}
      {...(all === '' ? {} : { title: all })}
    >
      {lead}
      {all === '' ? null : <span className="text-text-tertiary">{`: ${all}`}</span>}
    </DetailLine>
  )
}

/**
 * The checks line: failed, running or passed; nothing when none ran or none was read. A merged or
 * closed request's failed checks are history, so it says nothing of them.
 */
function ChecksLine({
  request,
  view,
}: {
  readonly request: LinkedChangeRequestGlyph
  readonly view: LinkedChangeRequestView | null
}) {
  const checks = view?.checks ?? null
  const live = request.state !== 'merged' && request.state !== 'closed'
  const failed = live ? (checks?.failed ?? request.failedChecks ?? 0) : 0
  if (failed > 0) return <FailedChecksLine failed={failed} checks={checks} />
  if (checks?.state === 'pending') {
    return (
      <DetailLine icon={<CircleDashed className="size-3 text-progress" />}>
        {`${count(checks.pending, 'check', 'checks')} running`}
      </DetailLine>
    )
  }
  if (checks?.state === 'passing') {
    return (
      <DetailLine icon={<CircleCheck className="size-3 text-success" />}>Checks passed</DetailLine>
    )
  }
  return null
}

/** Failed checks, unresolved comments and the watch, each on its own line when there is one. */
export function ChangeRequestCardDetails({
  request,
  view,
}: {
  readonly request: LinkedChangeRequestGlyph
  readonly view: LinkedChangeRequestView | null
}) {
  const comments = view?.unresolvedCommentCount ?? 0
  const watch = request.watch
  return (
    <>
      <ChecksLine request={request} view={view} />
      {comments > 0 ? (
        <DetailLine icon={<MessageSquare className="size-3 text-text-tertiary" />}>
          {count(comments, 'unresolved comment', 'unresolved comments')}
        </DetailLine>
      ) : null}
      {watch === null ? null : (
        <DetailLine icon={<Eye className="size-3 text-text-tertiary" />}>
          {watch.until === 'checks'
            ? 'Watching until checks finish'
            : 'Watching until it merges or closes'}
        </DetailLine>
      )}
    </>
  )
}
