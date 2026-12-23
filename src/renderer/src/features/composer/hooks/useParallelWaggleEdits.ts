import { type ParallelWaggleDraft } from '../lib/parallel-waggle-draft'
import { useComposerStore } from '../state/composer-store'

/**
 * Edits the composer's Parallel Waggle. The edit reads the draft as it is when it runs, so a
 * handler never writes over a change made since it rendered.
 */
export function useParallelWaggleEdits() {
  const setParallelWaggle = useComposerStore((state) => state.setParallelWaggle)
  return (update: (draft: ParallelWaggleDraft) => ParallelWaggleDraft) => {
    const current = useComposerStore.getState().parallelWaggle
    if (current) setParallelWaggle(update(current))
  }
}
