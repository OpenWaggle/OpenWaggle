import type { VcsChangeRequestDetails } from '@shared/types/git'
import { GitMerge } from 'lucide-react'
import { useId } from 'react'
import { providerSiteLabel } from '@/features/session-summary/components'
import { Button } from '@/shared/ui/Button'
import { Select } from '@/shared/ui/Select'
import { ChangeRequestWebsiteButton } from './ChangeRequestWebsiteButton'
import type { ChangeRequestPanelController } from './use-change-request-panel-controller'

/** The merge method and Merge, both off whenever a merge cannot run. */
function MergeRow({
  controller,
  selected,
  describedBy,
}: {
  readonly controller: ChangeRequestPanelController
  readonly selected: VcsChangeRequestDetails
  readonly describedBy: string | undefined
}) {
  return (
    <div className="flex gap-2">
      <label className="sr-only" htmlFor="change-request-merge-method">
        Merge method
      </label>
      <Select
        id="change-request-merge-method"
        selectSize="xs"
        // Off with Merge, and drawn as off as Merge is: the shared Select draws no disabled look.
        className="min-w-0 flex-1 disabled:cursor-not-allowed disabled:opacity-50"
        value={controller.effectiveMethod}
        disabled={!controller.mergeAllowed}
        aria-disabled={!controller.mergeAllowed || controller.merging}
        onChange={(event) => {
          if (controller.merging) return
          const next = selected.merge.methods.find((candidate) => candidate === event.target.value)
          if (next) controller.setMethod(next)
        }}
      >
        {selected.merge.methods.map((value) => (
          <option key={value} value={value}>
            {value}
          </option>
        ))}
      </Select>
      <Button
        variant="primary"
        disabled={!controller.mergeAllowed}
        aria-disabled={!controller.mergeAllowed || controller.merging}
        aria-describedby={describedBy}
        onClick={() => {
          if (controller.mergeAllowed && !controller.merging) controller.merge()
        }}
        leftIcon={<GitMerge className="size-3.5" aria-hidden="true" />}
      >
        {controller.merging ? 'Merging…' : 'Merge'}
      </Button>
    </div>
  )
}

/**
 * The merge method, Merge itself and the provider's page. When Merge is off, the verdict above
 * says why and describes it (`verdictId`): the host's reason would repeat its blockers in other
 * words (a draft, conflicts, a failed required check, a merge), so it shows under Merge only when
 * the verdict names none. A merged or closed request has no merge to make, so only its page shows.
 */
export function ChangeRequestMergeControls({
  controller,
  verdictId,
}: {
  readonly controller: ChangeRequestPanelController
  readonly verdictId: string | null
}) {
  const reasonId = useId()
  const selected = controller.selected
  if (!selected) return null
  const mergeStatus = controller.merging ? 'Merging…' : (controller.mergeMessage ?? '')
  const finished = selected.state === 'merged' || selected.state === 'closed'
  const reason = controller.mergeDisabledReason
  const showsReason = reason !== null && verdictId === null && !finished
  const describedBy = controller.mergeAllowed ? undefined : (verdictId ?? undefined)
  return (
    <div className="mt-3 space-y-2">
      {finished ? null : (
        <MergeRow
          controller={controller}
          selected={selected}
          describedBy={showsReason ? reasonId : describedBy}
        />
      )}
      {showsReason ? (
        <p id={reasonId} className="text-xs text-text-secondary">
          {reason}
        </p>
      ) : null}
      <output
        aria-live="polite"
        aria-atomic="true"
        className={mergeStatus ? 'block text-xs text-text-secondary' : 'sr-only'}
      >
        {mergeStatus}
      </output>
      <ChangeRequestWebsiteButton
        fullWidth
        ownerKey={controller.ownerKey}
        url={selected.url}
        label={providerSiteLabel(controller.snapshot?.provider.id ?? null, selected.url)}
      />
    </div>
  )
}
