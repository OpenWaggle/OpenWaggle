import { MIN_ATTEMPTS_PER_MODEL } from '@shared/constants/parallel-waggle'
import { THINKING_LEVEL_LABELS } from '@shared/constants/thinking-level-labels'
import type { SupportedModelId } from '@shared/types/brand'
import type { ProviderInfo } from '@shared/types/llm'
import type { LineupModel } from '@shared/types/parallel-waggle'
import { DEFAULT_THINKING_LEVEL } from '@shared/types/settings'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { X } from 'lucide-react'
import { useId, useState } from 'react'
import type { AskOtherModelsRequest } from '@/features/chat/model'
import { ModelOptions, ProviderModelIcon } from '@/features/providers/components'
import { defaultLineupsQueryOptions } from '@/queries/parallel-waggle'
import { applyParallelWaggleGroupEvent } from '@/queries/parallel-waggle-groups'
import { attemptsLabel } from '@/shared/lib/attempts-label'
import { api } from '@/shared/lib/ipc'
import { ipcFailureMessage } from '@/shared/lib/ipc-error-message'
import { Button } from '@/shared/ui/Button'
import { ModalDialog } from '@/shared/ui/ModalDialog'
import { NumberStepper } from '@/shared/ui/NumberStepper'
import { Select } from '@/shared/ui/Select'
import { useFusionModels } from '../hooks/useFusionModels'
import { useParallelWaggleNavigation } from '../hooks/useParallelWaggleNavigation'
import {
  askedAttempts,
  askPreselection,
  hasRoomToAsk,
  maxAskedAttempts,
  withAttemptsAt,
  withoutModelAt,
} from '../lib/ask-other-models'
import {
  appliedOrThrow,
  memberProvider,
  modelName,
  modelThinkingLevels,
  thinkingLevelFor,
} from '../lib/parallel-waggle-groups'

function useAskedModels(projectPath: string | null, sourceModel: SupportedModelId | null) {
  // The default may have been chosen on the Waggle Mode page a moment ago.
  const defaults = useQuery({
    ...defaultLineupsQueryOptions(projectPath),
    refetchOnMount: 'always',
  })
  const [edited, setEdited] = useState<readonly LineupModel[] | null>(null)
  const models = edited ?? askPreselection(defaults.data?.effective ?? null, sourceModel)
  return { models, edit: setEdited, loading: defaults.isPending }
}

function ModelRow({
  entry,
  index,
  models,
  providerModels,
  disabled,
  onChange,
}: {
  readonly providerModels: readonly ProviderInfo[]
  readonly entry: LineupModel
  readonly index: number
  readonly models: readonly LineupModel[]
  readonly disabled: boolean
  readonly onChange: (models: readonly LineupModel[]) => void
}) {
  const name = modelName(providerModels, entry.model)
  return (
    <li className="flex items-center gap-3 border-t border-border py-2.5 first:border-t-0">
      <span className="flex min-w-0 flex-1 items-center gap-2.5 text-sm text-text-primary">
        <ProviderModelIcon
          provider={memberProvider(entry)}
          className="size-3.5 shrink-0 text-text-secondary"
        />
        <span className="truncate">{name}</span>
        {entry.thinkingLevel === DEFAULT_THINKING_LEVEL ? null : (
          <span className="shrink-0 text-xs text-text-tertiary">
            {THINKING_LEVEL_LABELS[entry.thinkingLevel]}
          </span>
        )}
      </span>
      <NumberStepper
        label={`Attempts for ${name}`}
        value={entry.attempts}
        minimum={MIN_ATTEMPTS_PER_MODEL}
        maximum={maxAskedAttempts(models, index)}
        disabled={disabled}
        onValueChange={(attempts) => onChange(withAttemptsAt(models, index, attempts))}
      />
      <Button
        variant="ghost"
        size="icon-md"
        aria-label={`Remove ${name}`}
        disabled={disabled}
        onClick={() => onChange(withoutModelAt(models, index))}
      >
        <X className="size-3.5" />
      </Button>
    </li>
  )
}

function AddModelRow({
  addable,
  disabled,
  attempts,
  onAdd,
}: {
  readonly addable: readonly {
    readonly id: SupportedModelId
    readonly name: string
    readonly providerName: string
  }[]
  readonly disabled: boolean
  /** The attempts in all, this session's included; null before a model is chosen. */
  readonly attempts: number | null
  readonly onAdd: (modelId: string) => void
}) {
  const addId = useId()
  return (
    <div className="mt-2 flex items-center gap-2.5">
      <label htmlFor={addId} className="sr-only">
        Add a model
      </label>
      <Select
        id={addId}
        selectSize="sm"
        value=""
        disabled={disabled}
        onChange={(event) => onAdd(event.target.value)}
        className="min-w-52"
      >
        <option value="">Add a model…</option>
        <ModelOptions models={addable} />
      </Select>
      {attempts === null ? null : (
        <span className="ml-auto text-xs text-text-muted">
          {attemptsLabel(attempts)} with this session
        </span>
      )}
    </div>
  )
}

/**
 * Ask other models (Parallel Waggle v1.1): a small picker for the models that answer a message of
 * an existing Session, opened from that message's actions. It starts from the default Lineup, less
 * the Session's own model. The Session joins as an Attempt; each model forks it from just before
 * the message and gets the message again. A started group opens on its Overview; a refusal shows
 * here and leaves the picker as it was.
 */
export function AskOtherModelsDialog(props: AskOtherModelsRequest) {
  const titleId = useId()
  const queryClient = useQueryClient()
  const navigation = useParallelWaggleNavigation()
  const { models: selectable, providerModels } = useFusionModels()
  const { models, edit, loading } = useAskedModels(props.projectPath, props.sourceModel)
  // A key per opening: asking again after a lost answer finds the group it started.
  const [idempotencyKey] = useState(() => crypto.randomUUID())
  const [pending, setPending] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const used = new Set<string>(models.map((entry) => entry.model))
  const addable = selectable.filter((model) => !used.has(model.id))

  function addModel(value: string) {
    const model = addable.find((candidate) => candidate.id === value)
    if (!model) return
    edit([
      ...models,
      {
        model: model.id,
        thinkingLevel: thinkingLevelFor(modelThinkingLevels(providerModels, model.id)),
        attempts: MIN_ATTEMPTS_PER_MODEL,
      },
    ])
  }

  async function ask() {
    if (models.length === 0 || pending) return
    setPending(true)
    setError(null)
    try {
      const outcome = appliedOrThrow(
        await api.askOtherModels({
          idempotencyKey,
          sessionId: props.sessionId,
          messageNodeId: props.messageNodeId,
          models: [...models],
        }),
      )
      const { group } = outcome
      if (group) applyParallelWaggleGroupEvent(queryClient, { type: 'upserted', group })
      props.onClose()
      if (group) void navigation.openOverview(group.id)
    } catch (cause) {
      setError(ipcFailureMessage(cause, 'The models could not be asked.'))
    } finally {
      setPending(false)
    }
  }

  return (
    <ModalDialog
      labelledBy={titleId}
      onClose={props.onClose}
      dismissible={!pending}
      className="max-w-110"
    >
      <form
        className="p-5"
        onSubmit={(event) => {
          event.preventDefault()
          void ask()
        }}
      >
        <h2 id={titleId} className="text-sm font-semibold text-text-primary">
          Ask other models
        </h2>
        <p className="mt-1.5 text-xs leading-5 text-text-secondary">
          Each model gets this message in a copy of the session from just before it. This session
          joins them as an attempt.
        </p>
        {props.excerpt ? (
          <blockquote className="mt-3 line-clamp-2 rounded-lg border border-border-light bg-bg px-3 py-2 text-xs leading-5 text-text-tertiary">
            {props.excerpt}
          </blockquote>
        ) : null}
        <ul className="mt-3 flex flex-col" aria-label="Models to ask" aria-busy={loading}>
          {models.map((entry, index) => (
            <ModelRow
              key={entry.model}
              entry={entry}
              index={index}
              models={models}
              providerModels={providerModels}
              disabled={pending}
              onChange={edit}
            />
          ))}
        </ul>
        <AddModelRow
          addable={addable}
          disabled={pending || addable.length === 0 || !hasRoomToAsk(models)}
          attempts={models.length > 0 ? askedAttempts(models) + 1 : null}
          onAdd={addModel}
        />
        {error ? (
          <p role="alert" className="mt-3 text-xs text-error-text">
            {error}
          </p>
        ) : null}
        <div className="mt-5 flex justify-end gap-2">
          <Button variant="ghost" size="sm" disabled={pending} onClick={props.onClose}>
            Cancel
          </Button>
          <Button
            type="submit"
            variant="primary"
            size="sm"
            disabled={pending || models.length === 0}
          >
            Ask other models
          </Button>
        </div>
      </form>
    </ModalDialog>
  )
}
