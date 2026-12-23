import type { WagglePreset } from '@shared/types/waggle'
import type { LucideIcon } from 'lucide-react'
import type { useSaveWagglePresetMutation } from '@/queries/waggle-presets'
import type { useComposerProjectPath } from '../../hooks/useComposerProjectPath'
import type { pairToSave, unsavedCustomPair } from '../../lib/sequential-pair'

/**
 * What the Pairs menu's body takes from the chat surface's modules (`SequentialPairMenuBody`).
 * The body is a chunk of its own, so it imports none of them: any it imported would leave the
 * chat surface's chunks for one of its own, one more request before every chat is ready.
 */
export interface PairMenuPeers {
  readonly useComposerProjectPath: typeof useComposerProjectPath
  /** The composer's choice of Pair for this message. */
  readonly useSetPair: () => (pair: WagglePreset) => void
  readonly useSaveWagglePresetMutation: typeof useSaveWagglePresetMutation
  readonly unsavedCustomPair: typeof unsavedCustomPair
  readonly pairToSave: typeof pairToSave
  readonly classes: {
    readonly denseMenuItem: string
    readonly popoverLabel: string
    readonly separator: string
    readonly field: string
  }
  readonly Icons: { readonly Save: LucideIcon }
}
