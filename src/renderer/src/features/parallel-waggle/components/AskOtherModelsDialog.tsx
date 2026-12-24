import type { SupportedModelId } from '@shared/types/brand'
import type {
  AskOtherModelsCommand,
  Lineup,
  LineupModel,
  ParallelWaggleGroupSummary,
} from '@shared/types/parallel-waggle'
import type { ThinkingLevel } from '@shared/types/settings'
import { X } from 'lucide-react'
import { type KeyboardEvent, type ReactNode, useId, useRef, useState } from 'react'
import type { AskOtherModelsRequest } from '@/features/chat/model'
import { Button } from '@/shared/ui/Button'
import { ModalDialog } from '@/shared/ui/ModalDialog'
import { NumberStepper } from '@/shared/ui/NumberStepper'
import { Select } from '@/shared/ui/Select'
import {
  askedAttempts,
  askPreselection,
  type AskLimits,
  hasRoomToAsk,
  maxAskedAttempts,
  withAttemptsAt,
  withoutModelAt,
} from '../lib/ask-other-models'

/** A model the picker offers to add. */
export interface AskableModel {
  readonly id: SupportedModelId
  readonly name: string
  readonly providerName: string
}

/**
 * What the first load hands the picker (as the first-run dialog's host values do): the model list,
 * how the window words a model and a thinking level, and what happens once a group has started.
 * The picker imports none of it, so its chunk adds no seam to the first load's chunks.
 */
export interface AskOtherModelsHostValues {
  readonly models: readonly AskableModel[]
  readonly limits: AskLimits
  readonly nameOf: (model: SupportedModelId) => string
  /** The level a model starts at: the default one, or the highest the model has. */
  readonly levelFor: (model: SupportedModelId) => ThinkingLevel
  /** What a level reads as beside a model's name; null for the default level. */
  readonly levelLabel: (level: ThinkingLevel) => string | null
  readonly renderIcon: (model: SupportedModelId) => ReactNode
  readonly renderOptions: (models: readonly AskableModel[]) => ReactNode
  readonly onStarted: (group: ParallelWaggleGroupSummary) => void
  /** The default Lineup for this Session's project, read as the picker opens; undefined while it loads. */
  readonly defaultLineup: Lineup | null | undefined
  /** Why the default Lineup could not be read, as a sentence; null when it could or has not failed. */
  readonly defaultLoadError: string | null
  /** Asks the Host. It resolves to the group that started and rejects with a sentence to show. */
  readonly ask: (command: AskOtherModelsCommand) => Promise<ParallelWaggleGroupSummary | null>
}

export type AskOtherModelsDialogProps = AskOtherModelsRequest & AskOtherModelsHostValues

/**
 * An Escape inside a stepper takes back the number being typed. It must not also close the dialog
 * (the browser's close request is the key's default), or the edits made so far are lost.
 */
function keepEscapeInStepper(event: KeyboardEvent<HTMLFormElement>) {
  if (event.key !== 'Escape' || !(event.target instanceof HTMLElement)) return
  if (event.target.getAttribute('role') === 'spinbutton') event.preventDefault()
}

/** "1 attempt", "3 attempts". */
function attemptsText(count: number) {
  return `${String(count)} ${count === 1 ? 'attempt' : 'attempts'}`
}

function useAskedModels(host: AskOtherModelsHostValues, sourceModel: SupportedModelId | null) {
  const [edited, setEdited] = useState<readonly LineupModel[] | null>(null)
  const models = edited ?? askPreselection(host.defaultLineup ?? null, sourceModel, host.limits)
  return { models, edit: setEdited, loading: host.defaultLineup === undefined }
}

function ModelRow({
  entry,
  index,
  models,
  host,
  disabled,
  onChange,
}: {
  readonly host: AskOtherModelsHostValues
  readonly entry: LineupModel
  readonly index: number
  readonly models: readonly LineupModel[]
  readonly disabled: boolean
  readonly onChange: (models: readonly LineupModel[]) => void
}) {
  const name = host.nameOf(entry.model)
  const level = host.levelLabel(entry.thinkingLevel)
  return (
    <li className="flex items-center gap-3 border-t border-border py-2.5 first:border-t-0">
      <span className="flex min-w-0 flex-1 items-center gap-2.5 text-sm text-text-primary">
        {host.renderIcon(entry.model)}
        <span className="truncate">{name}</span>
        {level === null ? null : (
          <span className="shrink-0 text-xs text-text-tertiary">{level}</span>
        )}
      </span>
      <NumberStepper
        label={`Attempts for ${name}`}
        value={entry.attempts}
        minimum={host.limits.minPerModel}
        maximum={maxAskedAttempts(models, index, host.limits)}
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
  renderOptions,
  disabled,
  attempts,
  onAdd,
}: {
  readonly addable: readonly AskableModel[]
  readonly renderOptions: AskOtherModelsHostValues['renderOptions']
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
        {renderOptions(addable)}
      </Select>
      {attempts === null ? null : (
        <span className="ml-auto text-xs text-text-muted">
          {attemptsText(attempts)} with this session
        </span>
      )}
    </div>
  )
}

/**
 * Asking the Host for the models of the picker. Asking again after a lost answer finds the group
 * the first ask started, so a retry of the same models keeps its key; other models are another
 * ask, so they get another key.
 */
function useAsk(props: AskOtherModelsDialogProps, models: readonly LineupModel[]) {
  const lastAsk = useRef<{ readonly key: string; readonly models: string } | null>(null)
  const [pending, setPending] = useState(false)
  const [error, setError] = useState<string | null>(null)

  async function ask() {
    if (models.length === 0 || pending) return
    const asked = JSON.stringify(models)
    const idempotencyKey =
      lastAsk.current?.models === asked ? lastAsk.current.key : crypto.randomUUID()
    lastAsk.current = { key: idempotencyKey, models: asked }
    setPending(true)
    setError(null)
    try {
      const group = await props.ask({
        idempotencyKey,
        sessionId: props.sessionId,
        messageNodeId: props.messageNodeId,
        models: [...models],
      })
      props.onClose()
      if (group) props.onStarted(group)
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'The models could not be asked.')
    } finally {
      setPending(false)
    }
  }
  return { pending, error, ask }
}

/**
 * Ask other models (Parallel Waggle v1.1): a small picker for the models that answer a message of
 * an existing Session, opened from that message's actions. It starts from the default Lineup, less
 * the Session's own model. The Session joins as an Attempt; each model forks it from just before
 * the message and gets the message again. A started group opens on its Overview; a refusal shows
 * here and leaves the picker as it was.
 */
export function AskOtherModelsDialog(props: AskOtherModelsDialogProps) {
  const titleId = useId()
  const { models, edit, loading } = useAskedModels(props, props.sourceModel)
  const { pending, error, ask } = useAsk(props, models)
  const used = new Set<string>(models.map((entry) => entry.model))
  const addable = props.models.filter((model) => !used.has(model.id))

  function addModel(value: string) {
    const model = addable.find((candidate) => candidate.id === value)
    if (!model) return
    edit([
      ...models,
      {
        model: model.id,
        thinkingLevel: props.levelFor(model.id),
        attempts: props.limits.minPerModel,
      },
    ])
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
        onKeyDown={keepEscapeInStepper}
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
              host={props}
              disabled={pending}
              onChange={edit}
            />
          ))}
        </ul>
        <AddModelRow
          addable={addable}
          renderOptions={props.renderOptions}
          disabled={
            pending || loading || addable.length === 0 || !hasRoomToAsk(models, props.limits)
          }
          attempts={models.length > 0 ? askedAttempts(models) + 1 : null}
          onAdd={addModel}
        />
        {props.defaultLoadError === null ? null : (
          <p role="status" className="mt-3 text-xs text-text-muted">
            {props.defaultLoadError}
          </p>
        )}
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
