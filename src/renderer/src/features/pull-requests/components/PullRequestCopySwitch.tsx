import { useId } from 'react'
import { SegmentedRadioGroup } from '@/shared/ui/SegmentedRadioGroup'
import { copyMark } from '../lib/pull-request-row-presentation'
import type { SyncedCopies } from '../lib/pull-request-synced-rows'

/*
 * Above the detail of a request synced between GitHub and TanStack Source (ADR 0109): which copy
 * it shows, and the other one a press away, in the app's segmented control. Each copy is read from
 * its own host, so the detail below shows that host's checks, reviews, comments and actions.
 * Nothing here says whether comments sync between the hosts: nobody has confirmed that they do.
 * The hint shows beside the control when the bar is wide enough for one line, and is the group's
 * description either way.
 */

/** The copies in a fixed order: GitHub's first, then TanStack Source's. */
function inOrder(copies: SyncedCopies) {
  const github = copies.opened.repository.provider === 'github' ? copies.opened : copies.other
  const source = github === copies.opened ? copies.other : copies.opened
  return [github, source]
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
  const hintId = useId()
  const options = inOrder(copies).map((copy) => ({
    value: copy.url,
    label: copyMark(copy.repository.provider)?.name ?? copy.repository.host,
  }))
  return (
    <div className="@container/copy-switch shrink-0 border-b border-border px-4 py-2">
      <div className="flex items-center gap-3">
        <span aria-hidden="true" className="text-xs whitespace-nowrap text-text-tertiary">
          Showing the copy on
        </span>
        <SegmentedRadioGroup
          label="Showing the copy on"
          options={options}
          value={shown}
          describedBy={hintId}
          onSelect={onOpen}
        />
        <span
          id={hintId}
          className="sr-only text-xs whitespace-nowrap text-text-tertiary @xl/copy-switch:not-sr-only"
        >
          Each copy is read from its own host.
        </span>
      </div>
    </div>
  )
}
