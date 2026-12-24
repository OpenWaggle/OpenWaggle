import {
  MAX_ATTEMPTS_PER_GROUP,
  MAX_ATTEMPTS_PER_MODEL,
  MIN_ATTEMPTS_PER_MODEL,
} from '@shared/constants/parallel-waggle'
import { THINKING_LEVEL_LABELS } from '@shared/constants/thinking-level-labels'
import type { SupportedModelId } from '@shared/types/brand'
import type {
  AskOtherModelsCommand,
  ParallelWaggleGroupSummary,
} from '@shared/types/parallel-waggle'
import { DEFAULT_THINKING_LEVEL, type ThinkingLevel } from '@shared/types/settings'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { lazy, Suspense } from 'react'
import type { AskOtherModelsRequest } from '@/features/chat/model'
import { ModelOptions, ProviderModelIcon } from '@/features/providers/components'
import { defaultLineupsQueryOptions } from '@/queries/default-lineups'
import { applyParallelWaggleGroupEvent } from '@/queries/parallel-waggle-groups'
import { api } from '@/shared/lib/ipc'
import { ipcFailureMessage } from '@/shared/lib/ipc-error-message'
import { PanelErrorBoundary } from '@/shared/ui/PanelErrorBoundary'
import type { AskOtherModelsHostValues } from './AskOtherModelsDialog'
import { useFusionModels } from '../hooks/useFusionModels'
import { useParallelWaggleNavigation } from '../hooks/useParallelWaggleNavigation'
import {
  memberProvider,
  modelName,
  modelThinkingLevels,
  thinkingLevelFor,
} from '../lib/parallel-waggle-groups'

const LIMITS = {
  minPerModel: MIN_ATTEMPTS_PER_MODEL,
  maxPerModel: MAX_ATTEMPTS_PER_MODEL,
  // This Session counts as one Attempt of the group.
  maxAsked: MAX_ATTEMPTS_PER_GROUP - 1,
}
const FAILED = 'The models could not be asked.'
const DEFAULT_FAILED =
  'The default lineup could not be read, so the list starts empty. Add the models to ask.'

// The picker opens from a message's action, so its code loads when it is asked for. It imports
// nothing the first load has: this file hands it the values it would have imported.
const LazyAskOtherModelsDialog = lazy(() =>
  import('./AskOtherModelsDialog').then((module) => ({ default: module.AskOtherModelsDialog })),
)

async function askOtherModels(command: AskOtherModelsCommand) {
  try {
    const outcome = await api.askOtherModels(command)
    if (outcome.status === 'applied') return outcome.group
    throw new Error(outcome.status === 'refused' ? outcome.message : FAILED)
  } catch (cause) {
    throw new Error(ipcFailureMessage(cause, FAILED), { cause })
  }
}

/**
 * Ask other models' picker with what the first load knows about models and groups (ADR 0106),
 * behind a boundary and a Suspense, as every lazy surface is.
 */
function AskOtherModelsPicker(props: AskOtherModelsRequest) {
  // It renders while the picker is open and nothing below it compares its props, so the compiler's
  // cache for these closures (a slot each) would only add bytes to the first load.
  'use no memo'
  const { models, providerModels } = useFusionModels()
  const queryClient = useQueryClient()
  // The default may have been chosen on the Waggle Mode page a moment ago.
  const defaults = useQuery({
    ...defaultLineupsQueryOptions(props.projectPath),
    refetchOnMount: 'always',
  })
  const navigation = useParallelWaggleNavigation()
  const host: AskOtherModelsHostValues = {
    models,
    nameOf: (model) => modelName(providerModels, model),
    levelFor: (model) => thinkingLevelFor(modelThinkingLevels(providerModels, model)),
    levelLabel: (level: ThinkingLevel) =>
      level === DEFAULT_THINKING_LEVEL ? null : THINKING_LEVEL_LABELS[level],
    renderIcon: (model: SupportedModelId) => (
      <ProviderModelIcon
        provider={memberProvider({ model })}
        className="size-3.5 shrink-0 text-text-secondary"
      />
    ),
    renderOptions: (addable) => <ModelOptions models={addable} />,
    defaultLineup: defaults.isPending ? undefined : (defaults.data?.effective ?? null),
    defaultLoadError: defaults.isError && defaults.data === undefined ? DEFAULT_FAILED : null,
    limits: LIMITS,
    ask: askOtherModels,
    onStarted: (group: ParallelWaggleGroupSummary) => {
      applyParallelWaggleGroupEvent(queryClient, { type: 'upserted', group })
      void navigation.openOverview(group.id)
    },
  }
  return <LazyAskOtherModelsDialog {...props} {...host} />
}

export function AskOtherModelsHost(props: AskOtherModelsRequest) {
  return (
    <PanelErrorBoundary name="Ask other models">
      <Suspense fallback={null}>
        <AskOtherModelsPicker {...props} />
      </Suspense>
    </PanelErrorBoundary>
  )
}
