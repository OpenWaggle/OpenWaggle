import type { VcsChangeRequestDetails } from '@shared/types/git'
import { useId } from 'react'
import { Button } from '@/shared/ui/Button'
import { DiffCounts } from '@/shared/ui/DiffCounts'

const HEAD_COMMIT_DISPLAY_LENGTH = 12

const REVIEW_LABEL: Readonly<Record<VcsChangeRequestDetails['reviewDecision'], string>> = {
  approved: 'Approved',
  'changes-requested': 'Changes requested',
  'review-required': 'Review required',
  none: 'No review needed',
  unknown: 'Unknown',
}

const MERGEABILITY_LABEL: Readonly<Record<VcsChangeRequestDetails['mergeability'], string>> = {
  mergeable: 'No conflicts',
  conflicting: 'Has conflicts',
  blocked: 'Blocked',
  unknown: 'Being worked out',
}

function requestMetric(value: number | null, fallback = '—') {
  return value === null ? fallback : value.toLocaleString()
}

export function ChangeRequestDetailSummary({
  details,
}: {
  readonly details: VcsChangeRequestDetails
}) {
  return (
    <dl className="grid grid-cols-2 gap-x-3 gap-y-2 border-b border-border px-4 py-3 text-xs">
      <div className="min-w-0">
        <dt className="text-text-tertiary">Author</dt>
        <dd className="mt-0.5 truncate text-text-primary" title={details.author ?? undefined}>
          {details.author ?? 'Unknown'}
        </dd>
      </div>
      <div className="min-w-0">
        <dt className="text-text-tertiary">Review</dt>
        <dd className="mt-0.5 truncate text-text-primary">
          {REVIEW_LABEL[details.reviewDecision]}
        </dd>
      </div>
      {/* A merged or closed request merges no more; the verdict above says which it is. */}
      {details.state === 'merged' || details.state === 'closed' ? null : (
        <div className="min-w-0">
          <dt className="text-text-tertiary">Mergeability</dt>
          <dd className="mt-0.5 truncate text-text-primary">
            {MERGEABILITY_LABEL[details.mergeability]}
          </dd>
        </div>
      )}
      <div className="min-w-0">
        <dt className="text-text-tertiary">Head</dt>
        <dd
          className="mt-0.5 truncate font-mono text-text-primary"
          title={details.headCommit ?? undefined}
        >
          {details.headCommit?.slice(0, HEAD_COMMIT_DISPLAY_LENGTH) ?? 'Unavailable'}
        </dd>
      </div>
    </dl>
  )
}

export function ChangeRequestChangedFiles({
  details,
  currentRef,
  onOpenDiff,
}: {
  readonly details: VcsChangeRequestDetails
  readonly currentRef: string | null
  readonly onOpenDiff: () => void
}) {
  const headingId = useId()
  const reasonId = useId()
  const diffAvailable = currentRef === details.headRef
  return (
    <section className="px-4 py-3" aria-labelledby={headingId}>
      <div className="mb-2 flex min-h-6 items-center justify-between gap-2">
        <h3 id={headingId} className="text-xs font-semibold text-text-secondary">
          Changed files · {requestMetric(details.changedFiles)}
        </h3>
        <Button
          variant="ghost"
          size="xs"
          disabled={!diffAvailable}
          aria-describedby={diffAvailable ? undefined : reasonId}
          onClick={onOpenDiff}
        >
          Open in Changes
        </Button>
      </div>
      {diffAvailable ? null : (
        <p id={reasonId} className="mb-2 text-xs text-text-tertiary">
          The Changes panel shows this Session's branch. Check out{' '}
          <span className="break-all font-mono">{details.headRef}</span> to read this request's
          changes there.
        </p>
      )}
      <p className="mb-2 text-xs text-text-tertiary">
        <DiffCounts
          additions={details.additions ?? 0}
          deletions={details.deletions ?? 0}
          format={(count) => count.toLocaleString()}
        />
      </p>
      {details.files.length > 0 ? (
        <ul className="space-y-1">
          {details.files.map((file) => (
            <li key={file.path} className="flex min-w-0 items-center gap-2 text-xs">
              <span
                className="min-w-0 flex-1 truncate font-mono text-text-secondary"
                title={file.path}
              >
                {file.path}
              </span>
              {/* A binary, mode-only or renamed file without line changes has no counts, and a
                  zero side is left out, as in the Changes panel's navigator. */}
              <DiffCounts
                className="shrink-0"
                additions={file.additions}
                deletions={file.deletions}
              />
            </li>
          ))}
        </ul>
      ) : null}
    </section>
  )
}
