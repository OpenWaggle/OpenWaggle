import type { ParallelWaggleDraft } from '../../lib/parallel-waggle-draft'
import { useDockModels } from '../../hooks/useDockModels'
import { ParallelAddModel } from './ParallelAddModel'
import { ParallelLineupMenu } from './ParallelLineupMenu'
import { ParallelModelChip } from './ParallelModelChip'
import { ParallelOptionsPopover } from './ParallelOptionsPopover'
import { WaggleModeButton } from './WaggleModeButton'

/**
 * The Parallel Waggle row: it starts empty. Add model puts a chip in it, Start from lineup fills
 * several, and the trailing button overrides where Attempts run and whether to fuse, for this
 * message only.
 */
export function ParallelWaggleDock({ draft }: { readonly draft: ParallelWaggleDraft }) {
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
      <span aria-hidden="true" className="min-w-0 flex-1" />
      <ParallelOptionsPopover draft={draft} />
    </>
  )
}
