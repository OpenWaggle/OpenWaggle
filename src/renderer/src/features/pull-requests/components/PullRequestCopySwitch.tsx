import type { ChangeRequestPageRow } from '@shared/types/change-request-page'
import { useId } from 'react'
import { cn } from '@/shared/lib/cn'
import { Button } from '@/shared/ui/Button'
import { copyMark } from '../lib/pull-request-row-presentation'
import type { SyncedCopies } from '../lib/pull-request-synced-rows'

/*
 * Above the detail of a request synced between GitHub and TanStack Source (ADR 0109): which copy
 * it shows, and the other one a press away. Each copy is read from its own host, so the detail
 * below shows that host's checks, reviews, comments and actions. Nothing here says whether
 * comments sync between the hosts: nobody has confirmed that they do.
 */

/** GitHub's copy first, as the list's control and the hosts' own order put it. */
function inOrder(copies: SyncedCopies) {
  const both = [copies.opened, copies.other]
  return both.sort((left) => (left.repository.provider === 'github' ? -1 : 1))
}

export function PullRequestCopySwitch({
  copies,
  shown,
  onOpen,
}: {
  readonly copies: SyncedCopies
  /** The address of the copy the detail shows. */
  readonly shown: string
  readonly onOpen: (url: string) => void
}) {
  const labelId = useId()
  const hintId = useId()
  return (
    <div
      role="group"
      aria-labelledby={labelId}
      aria-describedby={hintId}
      className="flex shrink-0 flex-wrap items-center gap-x-3 gap-y-1.5 border-b border-border px-4 py-2"
    >
      <span id={labelId} className="text-xs text-text-tertiary">
        Showing the copy on
      </span>
      <span className="inline-flex rounded-md border border-border-light p-0.5">
        {inOrder(copies).map((copy: ChangeRequestPageRow) => {
          const pressed = copy.url === shown
          return (
            <Button
              key={copy.url}
              variant="unstyled"
              aria-pressed={pressed}
              onClick={() => onOpen(copy.url)}
              className={cn(
                'rounded px-2 py-0.5 text-xs whitespace-nowrap transition-colors',
                pressed
                  ? 'bg-bg-active font-medium text-text-primary'
                  : 'text-text-secondary hover:bg-bg-hover hover:text-text-primary',
              )}
            >
              {copyMark(copy.repository.provider)?.name}
            </Button>
          )
        })}
      </span>
      <span id={hintId} className="min-w-0 text-xs text-text-tertiary">
        Each copy is read from its own host.
      </span>
    </div>
  )
}
