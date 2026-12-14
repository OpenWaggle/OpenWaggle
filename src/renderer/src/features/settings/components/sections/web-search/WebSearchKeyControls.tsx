import { Check, KeyRound } from 'lucide-react'
import { useId, useState } from 'react'
import { ipcErrorMessage } from '@/shared/lib/ipc-error-message'
import { Button } from '@/shared/ui/Button'
import { TextInput } from '@/shared/ui/TextInput'
import { UNOPENED_SECRET_SENTENCE } from '@/queries/web-search'
import type { KeyPlace, WebSearchSettingsModel } from './use-web-search-settings'

interface KeyControlsProps {
  readonly service: string
  readonly name: string
  readonly model: WebSearchSettingsModel
  /** Opens the key field under the row; the row lays it out. */
  readonly editing: boolean
  readonly onEditingChange: (editing: boolean) => void
}

export function Tag({
  children,
  ready = false,
}: {
  readonly children: string
  readonly ready?: boolean
}) {
  return (
    <span
      className={
        ready
          ? 'inline-flex items-center gap-1 rounded-md bg-success/10 px-1.5 py-0.5 text-xs text-success'
          : 'rounded-md bg-bg-hover px-1.5 py-0.5 text-xs text-text-tertiary'
      }
    >
      {ready ? <Check aria-hidden="true" className="size-3" /> : null}
      {children}
    </span>
  )
}

/** Add key, or Key saved with Remove. A saved key is never shown again. */
export function KeyButtons({
  service,
  name,
  model,
  place,
  editing,
  onEditingChange,
}: KeyControlsProps & { readonly place: KeyPlace }) {
  if (model.keys.has(service)) {
    return (
      <>
        <Tag ready>Key saved</Tag>
        <Button
          variant="ghost"
          size="xs"
          aria-label={`Remove ${name} key`}
          disabled={model.removeKey.isPending}
          onClick={() => model.removeKey.mutate({ service, place })}
        >
          Remove
        </Button>
      </>
    )
  }
  return (
    <>
      {model.unopened.has(service) ? (
        <span className="text-xs text-warning">{UNOPENED_SECRET_SENTENCE}</span>
      ) : null}
      <Button
        size="xs"
        leftIcon={<KeyRound aria-hidden="true" className="size-3.5" />}
        disabled={editing}
        onClick={() => onEditingChange(true)}
      >
        Add key
      </Button>
    </>
  )
}

/**
 * Why removing this service's key failed, under the row whose Remove was pressed; the key is still
 * saved, so the row keeps saying so. Cleared when a removal is tried again.
 */
export function KeyRemovalError({
  service,
  place,
  model,
}: {
  readonly service: string
  readonly place: KeyPlace
  readonly model: WebSearchSettingsModel
}) {
  const removal = model.removeKey
  if (
    !removal.isError ||
    removal.variables.service !== service ||
    removal.variables.place !== place
  ) {
    return null
  }
  return (
    <p role="alert" className="basis-full pl-7 text-xs text-error-text">
      {ipcErrorMessage(removal.error)}
    </p>
  )
}

/** The key field: a password field, cleared once saved, and the reason a save failed. */
export function KeyEditor({
  service,
  name,
  model,
  onEditingChange,
}: Omit<KeyControlsProps, 'editing'>) {
  const id = useId()
  const [key, setKey] = useState('')
  const [error, setError] = useState<string | null>(null)
  const saving = model.saveKey.isPending

  function save() {
    if (key.trim() === '' || saving) return
    setError(null)
    model.saveKey.mutate(
      { service, key },
      {
        onSuccess: () => {
          setKey('')
          onEditingChange(false)
        },
        onError: (cause) => setError(ipcErrorMessage(cause)),
      },
    )
  }

  return (
    <div className="flex basis-full flex-wrap items-center gap-2 pl-7">
      <label htmlFor={id} className="sr-only">
        {`${name} key`}
      </label>
      <TextInput
        id={id}
        type="password"
        inputSize="sm"
        autoComplete="off"
        spellCheck={false}
        placeholder={`Paste your ${name} key`}
        className="min-w-48 flex-1"
        value={key}
        onChange={(event) => setKey(event.target.value)}
        onKeyDown={(event) => {
          if (event.key === 'Enter') save()
          if (event.key === 'Escape') onEditingChange(false)
        }}
      />
      <Button variant="primary" size="xs" disabled={key.trim() === '' || saving} onClick={save}>
        Save
      </Button>
      <Button size="xs" onClick={() => onEditingChange(false)}>
        Cancel
      </Button>
      {error ? (
        <p role="alert" className="basis-full text-xs text-error-text">
          {error}
        </p>
      ) : null}
    </div>
  )
}
