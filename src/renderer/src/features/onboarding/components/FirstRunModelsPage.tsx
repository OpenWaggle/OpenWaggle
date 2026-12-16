import type { ModelDisplayInfo, ProviderInfo } from '@shared/types/llm'
import { Search } from 'lucide-react'
import { useState } from 'react'
import { cn } from '@/shared/lib/cn'
import { Button } from '@/shared/ui/Button'
import { TextInput } from '@/shared/ui/TextInput'
import type { useFirstRunModel } from '../hooks/useFirstRunModel'
import type { useFirstRunModelChoices } from '../hooks/useFirstRunModelChoices'
import type { FirstRunRule } from '../lib/first-run-host'
import { enabledModelsOf } from '../lib/first-run-models-page'

/** How many models a provider lists before **Show all**. */
const SHORT_LIST_SIZE = 6

type FirstRunModel = ReturnType<typeof useFirstRunModel>
type ModelChoices = ReturnType<typeof useFirstRunModelChoices>

function modelMatches(model: ModelDisplayInfo, query: string) {
  return (
    query.length === 0 ||
    model.name.toLocaleLowerCase().includes(query) ||
    model.modelId.toLocaleLowerCase().includes(query)
  )
}

/** List order: an enabled model outranks Pi's default, which outranks the rest. */
const NOT_ENABLED_RANK = 2
const NOT_PI_DEFAULT_RANK = 1

/** Enabled models first, then Pi's default, then Pi's order. */
function listedModels(
  rule: FirstRunRule,
  provider: ProviderInfo,
  enabled: ReadonlySet<string>,
  query: string,
) {
  const piDefault = rule.piDefaultModel(provider)
  const rank = (model: ModelDisplayInfo) =>
    (enabled.has(model.id) ? 0 : NOT_ENABLED_RANK) +
    (model.id === piDefault?.id ? 0 : NOT_PI_DEFAULT_RANK)
  return rule
    .runnableModels(provider)
    .map((model, index) => ({ model, index }))
    .filter(({ model }) => modelMatches(model, query))
    .sort((left, right) => rank(left.model) - rank(right.model) || left.index - right.index)
    .map(({ model }) => model)
}

function ModelRow({
  model,
  enabled,
  isPiDefault,
  isDefault,
  choices,
}: {
  readonly model: ModelDisplayInfo
  readonly enabled: boolean
  readonly isPiDefault: boolean
  readonly isDefault: boolean
  readonly choices: ModelChoices
}) {
  return (
    <li
      className={cn(
        'flex min-h-10 items-center gap-2.5 border-b border-border px-3 py-1.5 text-sm last:border-b-0',
        enabled ? 'text-text-primary' : 'text-text-secondary',
      )}
    >
      <label className="flex min-w-0 flex-1 cursor-pointer items-center gap-2.5">
        <input
          type="checkbox"
          checked={enabled}
          onChange={(event) => choices.setModelEnabled(model.id, event.target.checked)}
          className="accent-accent"
        />
        <span className="min-w-0 truncate">{model.name}</span>
        {model.name === model.modelId ? null : (
          <span className="truncate font-mono text-xs text-text-tertiary">{model.modelId}</span>
        )}
      </label>
      {isPiDefault ? (
        <span className="shrink-0 rounded-full border border-accent/50 px-1.5 text-xs text-accent">
          Recommended
        </span>
      ) : null}
      {enabled ? (
        <label className="flex shrink-0 cursor-pointer items-center gap-1 text-xs text-text-tertiary">
          <input
            type="radio"
            name="first-run-default-model"
            checked={isDefault}
            onChange={() => choices.chooseDefault(model.id)}
            className="accent-accent"
          />
          Default
        </label>
      ) : null}
    </li>
  )
}

function ProviderModels({
  provider,
  setup,
  choices,
  query,
}: {
  readonly provider: ProviderInfo
  readonly setup: FirstRunModel
  readonly choices: ModelChoices
  readonly query: string
}) {
  const [showAll, setShowAll] = useState(false)
  const { rule } = setup
  const enabled = new Set(
    enabledModelsOf(rule, provider, setup.enabledModels).map((model) => model.id),
  )
  // Ordered by what was on when the list appeared, so a row never moves under the pointer.
  const [firstEnabled] = useState(() => enabled)
  const listed = listedModels(rule, provider, firstEnabled, query)
  const shortLength = Math.max(SHORT_LIST_SIZE, firstEnabled.size)
  const shown = showAll || query.length > 0 ? listed : listed.slice(0, shortLength)
  const total = rule.runnableModels(provider).length
  const piDefault = rule.piDefaultModel(provider)

  return (
    <section className="flex flex-col gap-1.5" aria-label={`${provider.displayName} models`}>
      <h3 className="text-xs font-medium text-text-secondary">
        {provider.displayName}{' '}
        <span className="font-normal text-text-tertiary">
          · {enabled.size} of {total} on
        </span>
      </h3>
      {shown.length > 0 ? (
        <ul className="overflow-hidden rounded-md border border-border bg-bg">
          {shown.map((model) => (
            <ModelRow
              key={model.id}
              model={model}
              enabled={enabled.has(model.id)}
              isPiDefault={model.id === piDefault?.id}
              isDefault={model.id === setup.defaultModel?.id}
              choices={choices}
            />
          ))}
        </ul>
      ) : (
        <p className="text-xs text-text-tertiary">No {provider.displayName} model matches.</p>
      )}
      {query.length === 0 && listed.length > shortLength ? (
        <Button
          variant="link"
          size="none"
          className="self-start text-xs"
          onClick={() => setShowAll((current) => !current)}
        >
          {showAll ? 'Show fewer' : `Show all ${listed.length} models`}
        </Button>
      ) : null}
      {enabled.size === 0 ? (
        <p className="text-xs text-warning">
          {piDefault ? '' : `No recommended model for ${provider.displayName}. `}Pick at least one.
        </p>
      ) : null}
    </section>
  )
}

/**
 * Page 2 of the first-run dialog: the models of every connected provider, each starting with Pi's
 * default (a small catalog starts whole), and the one new Sessions start on.
 */
export function FirstRunModelsPage({
  setup,
  choices,
}: {
  readonly setup: FirstRunModel
  readonly choices: ModelChoices
}) {
  const [search, setSearch] = useState('')
  const query = search.trim().toLocaleLowerCase()

  return (
    <div className="flex flex-col gap-3">
      <p className="text-xs text-text-tertiary">
        These models appear in the composer's model menu. Change them any time in Settings ›
        Connections.
      </p>
      <div className="relative">
        <Search
          aria-hidden="true"
          className="pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2 text-text-tertiary"
        />
        <TextInput
          inputSize="sm"
          type="search"
          value={search}
          placeholder="Search models"
          aria-label="Search models"
          onChange={(event) => setSearch(event.target.value)}
          className="pl-8"
        />
      </div>
      {setup.connected.map((provider) => (
        <ProviderModels
          key={provider.provider}
          provider={provider}
          setup={setup}
          choices={choices}
          query={query}
        />
      ))}
      {setup.defaultModel ? (
        <p role="status" className="text-xs text-text-tertiary">
          New sessions start on{' '}
          <span className="text-text-secondary">{setup.defaultModel.name}</span>. Pick another with
          Default.
        </p>
      ) : null}
    </div>
  )
}
