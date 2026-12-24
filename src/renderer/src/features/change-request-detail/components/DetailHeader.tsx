import type { ChangeRequestState } from '@shared/types/change-request'
import type { ChangeRequestPageDetail } from '@shared/types/change-request-page'
import {
  changeRequestNumberText,
  getChangeRequestTerminology,
} from '@shared/utils/source-control-presentation'
import {
  GitMerge,
  GitPullRequest,
  GitPullRequestClosed,
  GitPullRequestDraft,
  X,
} from 'lucide-react'
import type { ReactNode } from 'react'
import { cn } from '@/shared/lib/cn'
import { Button } from '@/shared/ui/Button'
import { mergeSentenceLead } from '../model/detail-words'
import { DetailActions } from './DetailActions'
import { BranchName, RelativeTime } from './detail-parts'

const STATE_BADGE: Readonly<
  Record<
    ChangeRequestState,
    { readonly label: string; readonly tone: string; readonly Icon: typeof GitMerge }
  >
> = {
  open: { label: 'Open', tone: 'border-success/40 text-success', Icon: GitPullRequest },
  draft: { label: 'Draft', tone: 'border-neutral/40 text-neutral', Icon: GitPullRequestDraft },
  merged: { label: 'Merged', tone: 'border-review/40 text-review', Icon: GitMerge },
  closed: { label: 'Closed', tone: 'border-error/40 text-error-text', Icon: GitPullRequestClosed },
}

export function StateBadge({ state }: { readonly state: ChangeRequestState }) {
  const { label, tone, Icon } = STATE_BADGE[state]
  return (
    <span
      className={cn(
        'inline-flex h-5 shrink-0 items-center gap-1 rounded-full border px-2 text-xs font-medium',
        tone,
      )}
    >
      <Icon className="size-3" aria-hidden="true" />
      {label}
    </span>
  )
}

/** The repository's name, and that it is no project here when it is not (story 45). */
function RepositoryName({ page }: { readonly page: ChangeRequestPageDetail }) {
  const { owner, repository } = page.detail.repository
  const name = `${owner}/${repository}`
  return (
    <span className="inline-flex min-w-0 items-center gap-1.5">
      <span className="min-w-0 truncate" title={name}>
        {name}
      </span>
      {page.projectPath === null ? (
        <span
          className="shrink-0 rounded border border-border px-1 text-xs text-text-tertiary"
          title="No project here holds this repository. You can read and review the request."
        >
          Not a project
        </span>
      ) : null}
    </span>
  )
}

export interface DetailHeaderProps {
  readonly page: ChangeRequestPageDetail
  /** The request's commits, once the commits read says; null until then. */
  readonly commitCount: number | null
  readonly now: number
  readonly onClose: () => void
  /** Labels, reviewers and the merge verdict, under the actions. */
  readonly children: ReactNode
}

/**
 * The request at the top of the detail: its title and number, its state, what it merges, where
 * it lives, the actions, and (as children) its labels, reviewers and what blocks a merge.
 */
export function DetailHeader({ page, commitCount, now, onClose, children }: DetailHeaderProps) {
  const { detail } = page
  const provider = detail.repository.provider
  const noun = getChangeRequestTerminology(provider).singular
  const number = changeRequestNumberText(provider, detail.number)
  return (
    <header className="shrink-0 border-b border-border px-4 pt-3 pb-3">
      <div className="flex min-w-0 items-start gap-2">
        <h2
          tabIndex={-1}
          className="line-clamp-3 min-w-0 flex-1 break-words text-base font-semibold leading-snug text-text-primary focus:outline-none"
          title={detail.title}
        >
          {detail.title} <span className="font-normal text-text-tertiary">{number}</span>
        </h2>
        <Button
          variant="ghost"
          size="icon-sm"
          aria-label={`Close ${noun} ${number}`}
          title={`Close ${noun} ${number}`}
          onClick={onClose}
        >
          <X className="size-4" aria-hidden="true" />
        </Button>
      </div>
      <p className="mt-1.5 flex min-w-0 flex-wrap items-center gap-x-1.5 gap-y-1 text-xs text-text-tertiary">
        <StateBadge state={detail.state} />
        <span>{mergeSentenceLead(detail.state, detail.author, commitCount)}</span>
        <BranchName name={detail.baseRef} />
        <span>from</span>
        <BranchName name={detail.headRef} />
      </p>
      <p className="mt-1.5 flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1 text-xs text-text-tertiary">
        <RepositoryName page={page} />
        <span aria-hidden="true">·</span>
        <span className="shrink-0">
          Updated <RelativeTime iso={detail.updatedAt} now={now} />
        </span>
      </p>
      <DetailActions page={page} />
      {children}
    </header>
  )
}
