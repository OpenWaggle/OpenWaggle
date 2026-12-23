import type { ProviderInfo } from '@shared/types/llm'
import { ProviderModelIcon } from '@/features/providers/components'
import { Button } from '@/shared/ui/Button'
import {
  modelDisplayName,
  modelProvider,
  type ParallelWaggleDraft,
} from '../../lib/parallel-waggle-draft'
import { DockPopover } from './DockPopover'
import { DOCK_CHIP_CLASS, DOCK_SEPARATOR_CLASS, DOCK_WIDE_POPOVER_CLASS } from './dock-styles'
import { ParallelModelSettings } from './ParallelModelSettings'

interface ParallelOverflowChipProps {
  readonly draft: ParallelWaggleDraft
  /** Index of the first model that has no chip of its own. */
  readonly from: number
  readonly providerModels: readonly ProviderInfo[]
}

/**
 * "+N": the models that did not fit in the band's one line. Its popover lists each with the
 * settings its chip would have, so none of them is out of reach.
 */
export function ParallelOverflowChip({ draft, from, providerModels }: ParallelOverflowChipProps) {
  const hidden = draft.models.slice(from)
  if (hidden.length === 0) return null
  const label = `${String(hidden.length)} more ${hidden.length === 1 ? 'model' : 'models'}`
  return (
    <DockPopover
      ariaLabel="More models"
      className={`${DOCK_WIDE_POPOVER_CLASS} max-h-80 overflow-y-auto`}
      trigger={({ toggle }) => (
        <Button
          variant="unstyled"
          aria-label={label}
          title={label}
          className={`${DOCK_CHIP_CLASS} shrink-0 font-medium`}
          onClick={toggle}
        >
          +{hidden.length}
        </Button>
      )}
    >
      {(close) => (
        <>
          {hidden.map((entry, offset) => {
            const index = from + offset
            return (
              <section key={entry.model} aria-label={modelDisplayName(providerModels, entry.model)}>
                {offset > 0 ? <div className={DOCK_SEPARATOR_CLASS} /> : null}
                <div className="flex items-center gap-1.5 px-2.5 pt-1 text-xs font-medium text-text-primary">
                  <ProviderModelIcon
                    provider={modelProvider(entry.model)}
                    className="size-3.5 shrink-0 text-text-secondary"
                  />
                  <span className="min-w-0 truncate">
                    {modelDisplayName(providerModels, entry.model)}
                  </span>
                </div>
                <ParallelModelSettings
                  draft={draft}
                  index={index}
                  entry={entry}
                  providerModels={providerModels}
                  onRemoved={close}
                />
              </section>
            )
          })}
        </>
      )}
    </DockPopover>
  )
}
