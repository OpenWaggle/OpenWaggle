import { CUSTOM_WEB_SEARCH_PREFIX, isCustomWebSearchUrl } from '@shared/types/web-search'
import { Plus } from 'lucide-react'
import { useId, useState } from 'react'
import { Button } from '@/shared/ui/Button'
import { TextInput } from '@/shared/ui/TextInput'
import type { WebSearchSettingsModel } from './use-web-search-settings'
import { WebSearchSettingRow } from './WebSearchSettingRow'

const NAME_LIMIT = 40
/** Enough of a random id to tell your own services apart. */
const ID_LENGTH = 8

function problem(name: string, url: string) {
  if (name === '') return 'Give the service a name.'
  if (!isCustomWebSearchUrl(url)) return 'Enter an https:// address without a query string.'
  return null
}

/** Your own search service: a name and an HTTPS address that takes `q` and returns `results`. */
export function WebSearchCustomServiceForm({ model }: { readonly model: WebSearchSettingsModel }) {
  const nameId = useId()
  const urlId = useId()
  const [adding, setAdding] = useState(false)
  const [name, setName] = useState('')
  const [url, setUrl] = useState('')
  const [error, setError] = useState<string | null>(null)

  function close() {
    setAdding(false)
    setName('')
    setUrl('')
    setError(null)
  }

  function add() {
    const trimmed = { name: name.trim().slice(0, NAME_LIMIT), url: url.trim() }
    const found = problem(trimmed.name, trimmed.url)
    if (found) {
      setError(found)
      return
    }
    const id = `${CUSTOM_WEB_SEARCH_PREFIX}${crypto.randomUUID().slice(0, ID_LENGTH)}`
    const { settings } = model
    model.update({
      ...settings,
      customServices: [...settings.customServices, { id, ...trimmed }],
      order: [...settings.order, { service: id, on: true }],
    })
    close()
  }

  function keys(event: { readonly key: string }) {
    if (event.key === 'Enter') add()
    if (event.key === 'Escape') close()
  }

  const form = (
    <div className="flex basis-full flex-wrap items-center gap-2">
      <label htmlFor={nameId} className="sr-only">
        Service name
      </label>
      <TextInput
        id={nameId}
        inputSize="sm"
        autoComplete="off"
        placeholder="Name"
        className="w-36"
        value={name}
        onChange={(event) => setName(event.target.value)}
        onKeyDown={keys}
      />
      <label htmlFor={urlId} className="sr-only">
        Service address
      </label>
      <TextInput
        id={urlId}
        type="url"
        inputSize="sm"
        autoComplete="off"
        placeholder="https://search.example.com/api"
        className="min-w-56 flex-1"
        value={url}
        onChange={(event) => setUrl(event.target.value)}
        onKeyDown={keys}
      />
      <Button variant="primary" size="xs" onClick={add}>
        Add
      </Button>
      <Button size="xs" onClick={close}>
        Cancel
      </Button>
      {error ? (
        <p role="alert" className="basis-full text-xs text-error-text">
          {error}
        </p>
      ) : null}
    </div>
  )
  return (
    <WebSearchSettingRow
      name="Your own search service"
      description="Add any service that takes a question and returns a list of results."
      below={adding ? form : null}
    >
      <Button
        size="xs"
        leftIcon={<Plus aria-hidden="true" className="size-3.5" />}
        disabled={adding}
        onClick={() => setAdding(true)}
      >
        Add service
      </Button>
    </WebSearchSettingRow>
  )
}
