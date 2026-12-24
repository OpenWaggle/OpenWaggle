import type { WagglePreset } from '@shared/types/waggle'
import type { LucideIcon } from 'lucide-react'
import type { useSaveWagglePresetMutation } from '@/queries/waggle-presets'
import type { pairToSave, unsavedCustomPair } from '../../lib/sequential-pair'

/**
 * What the Pairs menu's body takes from the chat surface's modules (`SequentialPairMenuBody`).
 * The body is a chunk of its own, so it imports none of them: any it imported would leave the
 * chat surface's chunks for one of its own, one more request before every chat is ready.
 */
export interface PairMenuPeers {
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

/**
 * What the menu's body reads from the chat surface's hooks. The trigger's module calls them
 * (`SequentialPairPicker`) and hands their results over: a hook passed as a prop is not the same
 * function on every render as far as the React Compiler can tell, and it leaves such a component
 * uncompiled.
 */
export interface PairMenuLive {
  /** Sets the composer's choice of Pair for this message. */
  readonly setPair: (pair: WagglePreset) => void
  readonly saveMutation: ReturnType<typeof useSaveWagglePresetMutation>
}
