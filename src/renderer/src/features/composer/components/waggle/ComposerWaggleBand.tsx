import type { WagglePreset } from '@shared/types/waggle'
import { useRef } from 'react'
import { useElementWidth } from '../../hooks/useElementWidth'
import type { ParallelWaggleDraft } from '../../lib/parallel-waggle-draft'
import { useComposerStore } from '../../state/composer-store'
import { ParallelWaggleBand } from './ParallelWaggleBand'
import { SequentialWaggleBand } from './SequentialWaggleBand'

/**
 * The band at the top of the composer card while this message is a Waggle: Parallel Waggle's model
 * chips and fuse control, or Sequential Waggle's Pair and its two agents. It is a band of the
 * card, set off by a rule like the queued-edit bar, so the docks above the composer stay fused to
 * it. Nothing shows for a plain Session.
 *
 * It is one line at the usual composer widths: names truncate and the controls without a word to
 * say (add, lineups) are icons. Only a very narrow card lets it wrap.
 */
export function ComposerWaggleBand() {
  const parallel = useComposerStore((state) => state.parallelWaggle)
  const pair = useComposerStore((state) => state.selectedWagglePreset)
  if (!parallel && !pair) return null
  return <WaggleBandFrame parallel={parallel} pair={pair} />
}

/** The band while there is one, so its width is measured from the moment it is in the page. */
function WaggleBandFrame({
  parallel,
  pair,
}: {
  readonly parallel: ParallelWaggleDraft | null
  readonly pair: WagglePreset | null
}) {
  const bandRef = useRef<HTMLDivElement>(null)
  const width = useElementWidth(bandRef)
  return (
    <div
      ref={bandRef}
      data-testid="composer-waggle-band"
      className="@container/waggle-band border-b border-border px-3 py-1.5 pointer-coarse:min-h-touch-bar"
    >
      <div
        data-testid="composer-waggle-band-row"
        className="flex min-h-6 flex-nowrap items-center gap-1 @max-sm/waggle-band:flex-wrap"
      >
        {parallel ? <ParallelWaggleBand draft={parallel} bandWidth={width} /> : null}
        {pair ? <SequentialWaggleBand pair={pair} /> : null}
      </div>
    </div>
  )
}
