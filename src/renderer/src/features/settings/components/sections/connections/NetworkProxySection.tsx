import type { NetworkProxyState } from '@shared/types/network-proxy'
import { queryOptions, useQuery, useQueryClient } from '@tanstack/react-query'
import { Network } from 'lucide-react'
import { useId, useState } from 'react'
import { queryKeys } from '@/queries/query-keys'
import { api } from '@/shared/lib/ipc'
import { ipcErrorMessage } from '@/shared/lib/ipc-error-message'
import { Button } from '@/shared/ui/Button'
import { TextInput } from '@/shared/ui/TextInput'

const PLACEHOLDER = 'http://proxy.example.com:8080'
const networkProxyQuery = queryOptions({
  queryKey: queryKeys.networkProxy,
  queryFn: () => api.getNetworkProxy(),
})

function inUseText(state: NetworkProxyState) {
  if (state.active === null) return 'No proxy is in use. Requests go straight to the internet.'
  const from = state.active.source === 'settings' ? 'saved here' : 'from your shell'
  return `In use: ${state.active.address}, ${from}.`
}

/** What Remove leaves: the shell's proxy when it has one, else none. */
function removeText(environment: string | null) {
  return environment === null
    ? 'Remove turns the proxy off, and requests go straight to the internet.'
    : `Remove goes back to the proxy from your shell, ${environment}.`
}

/** How the shell's proxy variables are used: until an address is saved here, or once it is removed. */
function ShellVariablesText({ saved }: { readonly saved: boolean }) {
  const variables = (
    <>
      <code className="text-text-secondary">HTTPS_PROXY</code> or{' '}
      <code className="text-text-secondary">HTTP_PROXY</code> from your shell
    </>
  )
  return saved ? (
    <>The address saved here replaces {variables}. Remove it to use them.</>
  ) : (
    <>Until you save an address, OpenWaggle uses {variables}.</>
  )
}

/** The proxy in use, why the one set is not, and what Remove leaves. */
function ProxyStatus({ state }: { readonly state: NetworkProxyState }) {
  return (
    <>
      <p role="status" className="text-xs text-text-tertiary">
        {inUseText(state)}
      </p>
      {state.problem ? <p className="text-xs text-error-text">{state.problem}</p> : null}
      {state.saved ? (
        <p className="text-xs text-text-tertiary">{removeText(state.environment)}</p>
      ) : null}
    </>
  )
}

/**
 * Settings → Connections → Network proxy (ADR 0107): Pi's `httpProxy`, which every request and
 * command of OpenWaggle goes through. The window never gets a saved password: the address it
 * shows has its credentials hidden, so the field starts empty and replaces the saved one.
 */
export function NetworkProxySection() {
  const id = useId()
  const errorId = `${id}-error`
  const queryClient = useQueryClient()
  const proxy = useQuery(networkProxyQuery)
  const [value, setValue] = useState('')
  /** The action waiting for its answer: Save or Remove. */
  const [pending, setPending] = useState<'save' | 'remove' | null>(null)
  const saving = pending !== null
  const [error, setError] = useState<string | null>(null)
  /** A save that was written but could not be applied: not the field's fault. */
  const [notice, setNotice] = useState<string | null>(null)
  const state = proxy.data

  async function save(address: string) {
    if (saving) return
    setPending(address === '' ? 'remove' : 'save')
    try {
      const result = await api.saveNetworkProxy(address)
      setNotice(null)
      if (!result.ok && result.state === undefined) {
        setError(result.error)
        return
      }
      if (!result.ok) setNotice(result.error)
      setError(null)
      setValue('')
      queryClient.setQueryData(queryKeys.networkProxy, result.state)
    } catch (cause) {
      setError(ipcErrorMessage(cause))
    } finally {
      setPending(null)
    }
  }

  return (
    <div className="space-y-3">
      <div className="space-y-1 p-1">
        <div className="flex min-w-0 items-center gap-2.5">
          <Network className="size-4 shrink-0 text-text-tertiary" aria-hidden="true" />
          <h3 className="text-base font-semibold text-text-primary">Network proxy</h3>
        </div>
        <p className="max-w-180 pl-6.5 text-xs leading-5 text-text-tertiary">
          Model providers, source control, MCP servers, web search, updates and extension installs
          all go through this proxy, and so do the commands OpenWaggle starts.{' '}
          <ShellVariablesText saved={Boolean(state?.saved)} /> OpenWaggle reaches this computer and
          the hosts in <code className="text-text-secondary">NO_PROXY</code> directly. A change
          applies to new requests at once, with no restart. Commands already running keep the proxy
          they started with.
        </p>
      </div>
      <form
        aria-busy={saving}
        className="space-y-2 rounded-lg border border-border bg-bg-card px-5 py-3"
        onSubmit={(event) => {
          event.preventDefault()
          if (value.trim() !== '') void save(value)
        }}
      >
        <label htmlFor={id} className="block text-xs font-medium text-text-secondary">
          Proxy address
        </label>
        <div className="flex flex-wrap items-center gap-2">
          <TextInput
            id={id}
            inputSize="sm"
            monospace
            autoComplete="off"
            spellCheck={false}
            readOnly={saving}
            aria-invalid={error === null ? undefined : true}
            aria-describedby={error === null ? undefined : errorId}
            placeholder={PLACEHOLDER}
            className="min-w-0 flex-1 basis-60 aria-invalid:border-error/60"
            value={value}
            onChange={(event) => {
              setValue(event.target.value)
              setError(null)
            }}
          />
          <Button type="submit" variant="primary" disabled={value.trim() === ''}>
            {pending === 'save' ? 'Saving…' : 'Save'}
          </Button>
          {state?.saved ? (
            <Button variant="secondary" onClick={() => void save('')}>
              {pending === 'remove' ? 'Removing…' : 'Remove'}
            </Button>
          ) : null}
        </div>
        {error === null ? null : (
          <p id={errorId} role="alert" className="text-xs text-error-text">
            {error}
          </p>
        )}
        {notice === null ? null : (
          <p role="alert" className="text-xs text-error-text">
            {notice}
          </p>
        )}
        {proxy.isError ? (
          <p role="alert" className="text-xs text-error-text">
            Could not read the proxy setting: {ipcErrorMessage(proxy.error)}
          </p>
        ) : null}
        {state === undefined ? null : <ProxyStatus state={state} />}
      </form>
    </div>
  )
}
