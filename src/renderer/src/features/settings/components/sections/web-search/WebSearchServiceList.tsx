import {
  automaticOrder,
  WEB_SEARCH_SERVICES,
  webSearchKeyField,
  webSearchService,
  webSearchServiceUsable,
} from '@shared/types/web-search'
import { AUTOMATIC_WEB_SEARCH, type WebSearchSettings } from '@shared/types/web-search-settings'
import { ChevronDown, ChevronRight } from 'lucide-react'
import { useId, useState } from 'react'
import { Button } from '@/shared/ui/Button'
import type { WebSearchSettingsModel } from './use-web-search-settings'
import { KeyButtons, KeyEditor, KeyRemovalError, Tag } from './WebSearchKeyControls'

interface ServiceRowView {
  readonly id: string
  readonly name: string
  readonly description: string
  readonly free: boolean
  readonly custom: boolean
}

const MORE_SERVICES = WEB_SEARCH_SERVICES.filter((service) => service.more === true).length

/** The checked services of Order for Automatic. */
function automaticServices(settings: WebSearchSettings, keys: ReadonlySet<string>) {
  return automaticOrder(settings, keys)
    .filter((entry) => entry.on)
    .map((entry) => entry.service)
}

export function serviceName(settings: WebSearchSettings, id: string) {
  const custom = settings.customServices.find((service) => service.id === id)
  return custom?.name ?? webSearchService(id)?.name ?? id
}

function automaticDescription(settings: WebSearchSettings, keys: ReadonlySet<string>) {
  const services = automaticServices(settings, keys)
  const names = services.map((id) => serviceName(settings, id))
  const tried = names.join(', then ')
  // OpenAI leads on a ChatGPT sign-in unless it is checked, which tries it at its place instead.
  const first = services.includes('openai')
    ? `Tries ${tried}.`
    : `OpenAI when your model runs on a ChatGPT sign-in. Otherwise ${tried}.`
  return settings.service === AUTOMATIC_WEB_SEARCH
    ? `${first} Using ${names[0] ?? 'Exa'} now.`
    : first
}

function rows(model: WebSearchSettingsModel, showMore: boolean) {
  const { settings, keys } = model
  const listed: ServiceRowView[] = WEB_SEARCH_SERVICES.filter(
    (service) =>
      showMore || service.more !== true || settings.service === service.id || keys.has(service.id),
  ).map((service) => ({
    id: service.id,
    name: service.name,
    description: service.description ?? (keys.has(service.id) ? 'Ready.' : 'Needs a key.'),
    free: service.free === true,
    custom: false,
  }))
  const custom: ServiceRowView[] = settings.customServices.map((service) => ({
    id: service.id,
    name: service.name,
    description: 'A service you added.',
    free: false,
    custom: true,
  }))
  return [...listed, ...custom]
}

function ServiceSide({
  row,
  model,
  editing,
  onEditingChange,
}: {
  readonly row: ServiceRowView
  readonly model: WebSearchSettingsModel
  readonly editing: boolean
  readonly onEditingChange: (editing: boolean) => void
}) {
  if (row.custom) {
    return (
      <Button
        variant="ghost"
        size="xs"
        aria-label={`Remove ${row.name}`}
        onClick={() => removeCustom(model, row.id)}
      >
        Remove
      </Button>
    )
  }
  const takesKey = webSearchKeyField(row.id) !== undefined
  return (
    <>
      {row.free && !model.keys.has(row.id) ? <Tag>Free</Tag> : null}
      {takesKey ? (
        <KeyButtons
          service={row.id}
          name={row.name}
          model={model}
          place="service"
          editing={editing}
          onEditingChange={onEditingChange}
        />
      ) : null}
    </>
  )
}

function removeCustom(model: WebSearchSettingsModel, id: string) {
  const { settings } = model
  model.update({
    ...settings,
    service: settings.service === id ? AUTOMATIC_WEB_SEARCH : settings.service,
    order: settings.order.filter((entry) => entry.service !== id),
    customServices: settings.customServices.filter((service) => service.id !== id),
  })
}

function ServiceRow(props: {
  readonly row: ServiceRowView
  readonly model: WebSearchSettingsModel
  readonly group: string
  readonly editing: boolean
  readonly onEditingChange: (editing: boolean) => void
}) {
  const { row, model } = props
  const id = `${props.group}-${row.id}`
  const usable = webSearchServiceUsable(row.id, model.keys, model.settings)
  const selected = usable ? model.settings.service === row.id : false
  return (
    <div
      data-web-search-service={row.id}
      className="flex flex-wrap items-center gap-x-3 gap-y-2 border-b border-border px-4 py-3 last:border-b-0"
    >
      <input
        type="radio"
        id={id}
        name={props.group}
        value={row.id}
        checked={selected}
        disabled={!usable}
        className="size-4 shrink-0 accent-accent"
        onChange={() => model.update({ ...model.settings, service: row.id })}
      />
      <label htmlFor={id} className="flex min-w-0 flex-1 flex-col gap-0.5">
        <span className="text-xs font-medium text-text-primary">{row.name}</span>
        <span className="text-xs text-text-tertiary">{row.description}</span>
      </label>
      <div className="flex shrink-0 items-center gap-2">
        <ServiceSide
          row={row}
          model={model}
          editing={props.editing}
          onEditingChange={props.onEditingChange}
        />
      </div>
      <KeyRemovalError service={row.id} place="service" model={model} />
      {props.editing ? (
        <KeyEditor
          service={row.id}
          name={row.name}
          model={model}
          onEditingChange={props.onEditingChange}
        />
      ) : null}
    </div>
  )
}

/** Search with: Automatic, then each service, the rarer ones behind N more services. */
export function WebSearchServiceList({ model }: { readonly model: WebSearchSettingsModel }) {
  const group = useId()
  const headingId = useId()
  const [showMore, setShowMore] = useState(false)
  const [editing, setEditing] = useState<string | null>(null)
  const { settings, keys } = model
  const automaticSelected =
    !webSearchServiceUsable(settings.service, keys, settings) ||
    settings.service === AUTOMATIC_WEB_SEARCH
  return (
    <section aria-labelledby={headingId} className="space-y-3">
      <h4 id={headingId} className="text-sm font-semibold text-text-primary">
        Search with
      </h4>
      <div
        role="radiogroup"
        aria-labelledby={headingId}
        className="overflow-hidden rounded-lg border border-border bg-bg-card"
      >
        <div
          data-web-search-service="auto"
          className="flex items-center gap-3 border-b border-border px-4 py-3"
        >
          <input
            type="radio"
            id={`${group}-auto`}
            name={group}
            value={AUTOMATIC_WEB_SEARCH}
            checked={automaticSelected}
            className="size-4 shrink-0 accent-accent"
            onChange={() => model.update({ ...settings, service: AUTOMATIC_WEB_SEARCH })}
          />
          <label htmlFor={`${group}-auto`} className="flex min-w-0 flex-1 flex-col gap-0.5">
            <span className="text-xs font-medium text-text-primary">Automatic</span>
            <span className="text-xs text-text-tertiary">
              {automaticDescription(settings, keys)}
            </span>
          </label>
        </div>
        {rows(model, showMore).map((row) => (
          <ServiceRow
            key={row.id}
            row={row}
            model={model}
            group={group}
            editing={editing === row.id}
            onEditingChange={(open) => setEditing(open ? row.id : null)}
          />
        ))}
      </div>
      <Button
        variant="ghost"
        size="xs"
        aria-expanded={showMore}
        leftIcon={
          showMore ? (
            <ChevronDown aria-hidden="true" className="size-3.5" />
          ) : (
            <ChevronRight aria-hidden="true" className="size-3.5" />
          )
        }
        onClick={() => setShowMore(!showMore)}
      >
        {showMore ? 'Fewer services' : `${String(MORE_SERVICES)} more services`}
      </Button>
    </section>
  )
}
