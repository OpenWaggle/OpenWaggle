import type { ParallelWaggleDraft } from '../../lib/parallel-waggle-draft'
import { draftVariants } from '../../lib/parallel-waggle-variants'
import { useDockModels } from '../../hooks/useDockModels'
import { ParallelAddModel } from './ParallelAddModel'
import { ParallelAddVariant } from './ParallelAddVariant'
import { ParallelFusePopover } from './ParallelFusePopover'
import { ParallelLineupMenu } from './ParallelLineupMenu'
import { ParallelModelChip } from './ParallelModelChip'
import { WaggleModeButton } from './WaggleModeButton'

/**
 * The Parallel Waggle band: it starts empty. Add model puts a chip in it, Start from lineup fills
 * several, and the control at its end overrides whether to fuse, for this message only. Where
 * Attempts run is in the upper dock, in the place of the checkout.
 */
export function ParallelWaggleBand({ draft }: { readonly draft: ParallelWaggleDraft }) {
  const { providerModels } = useDockModels()
  return (
    <>
      <WaggleModeButton mode="parallel" />
      <span aria-hidden="true" className="h-3.5 w-px shrink-0 bg-border-light" />
      {draft.models.map((entry, index) => (
        <ParallelModelChip
          key={entry.model}
          draft={draft}
          index={index}
          entry={entry}
          providerModels={providerModels}
        />
      ))}
      <ParallelAddModel draft={draft} />
      <ParallelLineupMenu draft={draft} />
      {draftVariants(draft) ? null : <ParallelAddVariant draft={draft} />}
      <span aria-hidden="true" className="min-w-0 flex-1" />
      <ParallelFusePopover draft={draft} />
    </>
  )
}
