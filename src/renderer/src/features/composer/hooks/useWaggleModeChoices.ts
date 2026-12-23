import { useQueryClient } from '@tanstack/react-query'
import type { ModelSelectorMode } from '@/features/providers/components'
import { useChatStore } from '@/features/chat/state'
import { wagglePresetsQueryOptions } from '@/queries/waggle-presets'
import { ipcFailureMessage } from '@/shared/lib/ipc-error-message'
import { useUIStore } from '@/shell/ui-store'
import { EMPTY_PARALLEL_WAGGLE_DRAFT } from '../lib/parallel-waggle-draft'
import { useComposerStore } from '../state/composer-store'
import { useComposerProjectPath } from './useComposerProjectPath'

/**
 * The Waggle section at the top of the Model Picker. Parallel Waggle starts new Sessions, so only
 * a new-session composer offers it, a Chat's included. Sequential Waggle runs in a project (ADR
 * 0076: a Chat has none), in a new Session or an existing one. Starting Sequential picks the first
 * Pair; the dock changes it. Picking a model leaves Waggle (`leaveWaggle`).
 */
export function useWaggleModeChoices() {
  const projectPath = useComposerProjectPath()
  const queryClient = useQueryClient()
  const newSession = useChatStore((state) => state.activeSessionId === null)
  const pair = useComposerStore((state) => state.selectedWagglePreset)
  const parallel = useComposerStore((state) => state.parallelWaggle)
  const setParallelWaggle = useComposerStore((state) => state.setParallelWaggle)
  const setSelectedWagglePreset = useComposerStore((state) => state.setSelectedWagglePreset)

  async function startSequential() {
    if (pair) return
    const pairs = await queryClient.query(wagglePresetsQueryOptions(projectPath))
    const first = pairs[0]
    if (first) setSelectedWagglePreset(first)
  }

  const modes: ModelSelectorMode[] = []
  if (newSession) {
    modes.push({
      id: 'parallel',
      label: 'Parallel Waggle',
      description: 'Run on several models and fuse',
      selected: parallel !== null,
      onSelect: () => {
        if (!parallel) setParallelWaggle(EMPTY_PARALLEL_WAGGLE_DRAFT)
      },
    })
  }
  if (projectPath !== null) {
    modes.push({
      id: 'sequential',
      label: 'Sequential Waggle',
      description: 'Two agents take turns in one thread',
      selected: pair !== null,
      onSelect: () => {
        void startSequential().catch((error: unknown) => {
          useUIStore
            .getState()
            .showToast(ipcFailureMessage(error, 'Could not load the Waggle pairs.'), 'error')
        })
      },
    })
  }

  const activeMode = parallel
    ? ({ id: 'parallel', label: 'Parallel Waggle' } as const)
    : pair
      ? ({ id: 'sequential', label: pair.name } as const)
      : null

  function leaveWaggle() {
    setSelectedWagglePreset(null)
    setParallelWaggle(null)
  }

  // What the Model Picker takes: the choices, and the mode the composer is in.
  const selectorProps = { modes, ...(activeMode ? { activeMode } : {}) }
  return { modes, selectorProps, leaveWaggle }
}
