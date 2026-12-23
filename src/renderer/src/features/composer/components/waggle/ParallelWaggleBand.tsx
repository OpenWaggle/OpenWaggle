import type { ParallelWaggleDraft } from '../../lib/parallel-waggle-draft'
import { draftVariants } from '../../lib/parallel-waggle-variants'
import { visibleModelChips } from '../../lib/parallel-band-fit'
import { useDockModels } from '../../hooks/useDockModels'
import { ParallelAddModel } from './ParallelAddModel'
import { ParallelAddVariant } from './ParallelAddVariant'
import { ParallelFusePopover } from './ParallelFusePopover'
import { ParallelLineupMenu } from './ParallelLineupMenu'
import { ParallelModelChip } from './ParallelModelChip'
import { ParallelOverflowChip } from './ParallelOverflowChip'
import { ShrinkableSlot } from './ShrinkableSlot'
import { WaggleModeButton } from './WaggleModeButton'

/**
 * The Parallel Waggle band: it starts empty. Add model puts a chip in it, Start from lineup fills
 * several (chips beyond what fits in the line fold into "+N"), and the control at its end overrides whether to fuse, for this message only. Where
 * Attempts run is in the upper dock, in the place of the checkout.
 */
export function ParallelWaggleBand({
  draft,
  bandWidth,
}: {
  readonly draft: ParallelWaggleDraft
  /** The band's width in px, 0 while unknown: it sets how many chips fit before "+N". */
  readonly bandWidth: number
}) {
  const { providerModels } = useDockModels()
  const shown = visibleModelChips(bandWidth, draft.models.length)
  return (
    <>
      <WaggleModeButton mode="parallel" />
      <span aria-hidden="true" className="h-3.5 w-px shrink-0 bg-border-light" />
      {draft.models.slice(0, shown).map((entry, index) => (
        <ShrinkableSlot key={entry.model}>
          <ParallelModelChip
            draft={draft}
            index={index}
            entry={entry}
            providerModels={providerModels}
          />
        </ShrinkableSlot>
      ))}
      <ParallelOverflowChip draft={draft} from={shown} providerModels={providerModels} />
      <ParallelAddModel draft={draft} />
      <ShrinkableSlot>
        <ParallelLineupMenu draft={draft} />
      </ShrinkableSlot>
      {draftVariants(draft) ? null : <ParallelAddVariant draft={draft} />}
      <span aria-hidden="true" className="min-w-0 flex-1" />
      <ParallelFusePopover draft={draft} />
    </>
  )
}
