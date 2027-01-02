import type { IssuePageDetail } from '@shared/types/issue-page'
import { SquarePen } from 'lucide-react'
import { lazy, Suspense, useState } from 'react'
import { cn } from '@/shared/lib/cn'
import { Button } from '@/shared/ui/Button'
import { useIssueWorkOn } from '../hooks/use-issue-work-on'
import { issueNumberText, trackerDisplayName } from '../lib/issue-presentation'

const LazyCloneWorkOnDialog = lazy(() =>
  import('@/features/repository-clone/components').then((module) => ({
    default: module.CloneWorkOnDialog,
  })),
)

/** The bar's one filled action, as the Pull requests detail draws its own Work on this. */
const ACCENT_FILL =
  'inline-flex shrink-0 items-center gap-1.5 rounded-md border border-transparent bg-accent-fill px-2.5 py-1.5 text-xs font-medium whitespace-nowrap text-on-accent hover:brightness-110'

export interface IssueWorkOnButtonProps {
  /** The issue as the Issues page read it, with the project here that holds its repository. */
  readonly page: IssuePageDetail
  /** A refusal's sentence to show beside the bar, or null to clear it. */
  readonly onNotice: (message: string | null) => void
  readonly className?: string
}

function workOnTitle(page: IssuePageDetail) {
  const { repository, number } = page.detail
  return page.projectPath === null
    ? `Clone ${repository} and start a Session on ${issueNumberText(number)}`
    : `Start a Session in ${repository} on ${issueNumberText(number)}`
}

/**
 * "Work on this" for an issue (#702, PR #834): starts a Session in the project that holds the
 * issue's repository, links the issue to it and seeds its composer with the issue. When the
 * repository is not a project here, it opens the "Clone and work on this" dialog instead, which
 * clones it with the Host clone service and then starts the Session.
 */
export function IssueWorkOnButton({ page, onNotice, className }: IssueWorkOnButtonProps) {
  const [cloneOpen, setCloneOpen] = useState(false)
  const work = useIssueWorkOn(page, onNotice)
  const { detail, projectPath } = page
  const { cloneRepository } = work

  const press = () => {
    if (projectPath !== null) {
      void work.start()
      return
    }
    if (cloneRepository === null) {
      onNotice(
        `OpenWaggle cannot clone from ${trackerDisplayName(detail.tracker)}. Add a clone of ${detail.repository} as a project, then try again.`,
      )
      return
    }
    onNotice(null)
    setCloneOpen(true)
  }

  return (
    <>
      <Button
        variant="unstyled"
        className={cn(ACCENT_FILL, className)}
        aria-disabled={work.pending}
        aria-busy={work.pending ? true : undefined}
        title={workOnTitle(page)}
        leftIcon={<SquarePen className="size-3.5" aria-hidden="true" />}
        onClick={press}
      >
        {work.pending ? 'Starting…' : 'Work on this'}
      </Button>
      {cloneOpen && cloneRepository !== null ? (
        <Suspense fallback={null}>
          <LazyCloneWorkOnDialog
            subject={{ kind: 'issue', repository: cloneRepository, url: detail.url }}
            site={trackerDisplayName(detail.tracker)}
            reference={issueNumberText(detail.number)}
            detail={detail.title}
            onProjectAdded={work.onProjectAdded}
            onClose={() => setCloneOpen(false)}
            onStarted={work.handleStarted}
            onWorkOnRefused={onNotice}
          />
        </Suspense>
      ) : null}
    </>
  )
}
