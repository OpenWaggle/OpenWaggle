import { GitMerge } from 'lucide-react'
import { providerSiteLabel } from '@/features/session-summary/components'
import { Button } from '@/shared/ui/Button'
import { Select } from '@/shared/ui/Select'
import { ChangeRequestWebsiteButton } from './ChangeRequestWebsiteButton'
import type { ChangeRequestPanelController } from './use-change-request-panel-controller'

/** The merge method, Merge itself and the provider's page; the Overview's blockers say why not. */
export function ChangeRequestMergeControls({
  controller,
}: {
  readonly controller: ChangeRequestPanelController
}) {
  const selected = controller.selected
  if (!selected) return null
  const mergeStatus = controller.merging ? 'Merging…' : (controller.mergeMessage ?? '')
  return (
    <div className="mt-3 space-y-2">
      <div className="flex gap-2">
        <label className="sr-only" htmlFor="change-request-merge-method">
          Merge method
        </label>
        <Select
          id="change-request-merge-method"
          selectSize="xs"
          className="min-w-0 flex-1"
          value={controller.effectiveMethod}
          disabled={!controller.mergeAllowed}
          aria-disabled={!controller.mergeAllowed || controller.merging}
          onChange={(event) => {
            if (controller.merging) return
            const next = selected.merge.methods.find(
              (candidate) => candidate === event.target.value,
            )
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
          title={controller.mergeDisabledReason ?? undefined}
          onClick={() => {
            if (controller.mergeAllowed && !controller.merging) controller.merge()
          }}
          leftIcon={<GitMerge className="size-3.5" aria-hidden="true" />}
        >
          {controller.merging ? 'Merging…' : 'Merge'}
        </Button>
      </div>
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
