import type { WagglePreset } from '@shared/types/waggle'
import { useComposerStore } from '../state/composer-store'

/**
 * Edits the Pair this message runs. The change is this message's alone: the saved Pair is never
 * written. The edit reads the Pair as it is when it runs, so a handler never writes over a change
 * made since it rendered.
 */
export function useSequentialEdits() {
  const setPair = useComposerStore((state) => state.setSelectedWagglePreset)
  return (update: (pair: WagglePreset) => WagglePreset) => {
    const current = useComposerStore.getState().selectedWagglePreset
    if (current) setPair(update(current))
  }
}
