import type { Lineup } from '@shared/types/parallel-waggle'
import type { useNavigate } from '@tanstack/react-router'
import type { LucideIcon } from 'lucide-react'
import type { useSaveLineupMutation } from '@/queries/parallel-waggle'
import type { useComposerProjectPath } from '../../hooks/useComposerProjectPath'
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
  readonly useComposerProjectPath: typeof useComposerProjectPath
  readonly useNavigate: typeof useNavigate
  readonly useParallelWaggleEdits: typeof useParallelWaggleEdits
  readonly useProviderModels: () => ReturnType<typeof useDockModels>['providerModels']
  /** The saved Lineups, read only while the menu is open. */
  readonly useLineups: (projectPath: string | null) => {
    readonly data: readonly Lineup[] | undefined
    readonly isError: boolean
  }
  readonly useSaveLineupMutation: typeof useSaveLineupMutation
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
