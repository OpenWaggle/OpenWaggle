import { useComposerStore } from '../../state/composer-store'
import { ParallelVariantTabs } from './ParallelVariantTabs'

/** The prompt variant tabs when this message is a Parallel Waggle with more than one prompt. */
export function ParallelVariantTabsRow() {
  const parallel = useComposerStore((state) => state.parallelWaggle)
  return parallel ? <ParallelVariantTabs draft={parallel} /> : null
}
