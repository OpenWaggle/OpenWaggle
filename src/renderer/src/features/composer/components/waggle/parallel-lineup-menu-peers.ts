import type { Lineup } from '@shared/types/parallel-waggle'
import type { useNavigate } from '@tanstack/react-router'
import type { LucideIcon } from 'lucide-react'
import type { useSaveLineupMutation } from '@/queries/parallel-waggle'
import type { useDockModels } from '../../hooks/useDockModels'
import type { useParallelWaggleEdits } from '../../hooks/useParallelWaggleEdits'
import type {
  lineupModelsOf,
  lineupWasEdited,
  modelsLine,
  withLineupFilled,
  withModelsCleared,
} from '../../lib/parallel-waggle-draft'

/**
 * What the Lineups menu's body takes from the chat surface's modules (`ParallelLineupMenuBody`).
 * The body is a chunk of its own, so it imports none of them: any it imported would leave the
 * chat surface's chunks for one of its own, one more request before every chat is ready.
 */
export interface LineupMenuPeers {
  readonly draftEdits: {
    readonly lineupModelsOf: typeof lineupModelsOf
    readonly lineupWasEdited: typeof lineupWasEdited
    readonly modelsLine: typeof modelsLine
    readonly withLineupFilled: typeof withLineupFilled
    readonly withModelsCleared: typeof withModelsCleared
  }
  readonly classes: {
    readonly denseMenuItem: string
    readonly popoverLabel: string
    readonly separator: string
    readonly field: string
  }
  readonly Icons: { readonly Save: LucideIcon; readonly SquarePen: LucideIcon }
  readonly maxLineupNameLength: number
}

/**
 * What the open menu's body reads from the chat surface's hooks. The trigger's module calls them
 * (`OpenLineupMenu`) and hands their results over: a hook passed as a prop is not the same function
 * on every render as far as the React Compiler can tell, and it leaves such a component uncompiled.
 */
export interface LineupMenuLive {
  readonly navigate: ReturnType<typeof useNavigate>
  readonly edit: ReturnType<typeof useParallelWaggleEdits>
  readonly providerModels: ReturnType<typeof useDockModels>['providerModels']
  /** The saved Lineups, read only while the menu is open. */
  readonly lineups: readonly Lineup[] | undefined
  readonly lineupsFailed: boolean
  readonly saveMutation: ReturnType<typeof useSaveLineupMutation>
}
