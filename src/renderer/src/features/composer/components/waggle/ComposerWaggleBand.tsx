import { useComposerStore } from '../../state/composer-store'
import { ParallelWaggleBand } from './ParallelWaggleBand'
import { SequentialWaggleBand } from './SequentialWaggleBand'

/**
 * The band at the top of the composer card while this message is a Waggle: Parallel Waggle's model
 * chips and fuse control, or Sequential Waggle's Pair and its two agents. It is a band of the
 * card, set off by a rule like the queued-edit bar, so the docks above the composer stay fused to
 * it. Nothing shows for a plain Session.
 */
export function ComposerWaggleBand() {
  const parallel = useComposerStore((state) => state.parallelWaggle)
  const pair = useComposerStore((state) => state.selectedWagglePreset)
  if (!parallel && !pair) return null
  return (
    <div
      data-testid="composer-waggle-band"
      className="flex min-h-9 flex-wrap items-center gap-1.5 border-b border-border px-3 py-1.5 pointer-coarse:min-h-touch-bar"
    >
      {parallel ? <ParallelWaggleBand draft={parallel} /> : null}
      {pair ? <SequentialWaggleBand pair={pair} /> : null}
    </div>
  )
}
