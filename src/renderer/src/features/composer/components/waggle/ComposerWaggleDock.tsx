import { useComposerStore } from '../../state/composer-store'
import { ComposerDock } from '../ComposerDock'
import { ParallelVariantTabs } from './ParallelVariantTabs'
import { ParallelWaggleDock } from './ParallelWaggleDock'
import { SequentialWaggleDock } from './SequentialWaggleDock'

/**
 * The calm dock above the composer while this message is a Waggle: Parallel Waggle's optional
 * prompt variant tabs and model chips, or Sequential Waggle's Pair and its two agents. Nothing
 * shows for a plain Session.
 */
export function ComposerWaggleDock() {
  const parallel = useComposerStore((state) => state.parallelWaggle)
  const pair = useComposerStore((state) => state.selectedWagglePreset)
  if (!parallel && !pair) return null
  return (
    <ComposerDock>
      {parallel ? <ParallelVariantTabs draft={parallel} /> : null}
      <div
        data-testid="composer-waggle-dock"
        className="flex min-h-9 flex-wrap items-center gap-1.5 px-2.5 py-1.5"
      >
        {parallel ? <ParallelWaggleDock draft={parallel} /> : null}
        {pair ? <SequentialWaggleDock pair={pair} /> : null}
      </div>
    </ComposerDock>
  )
}
