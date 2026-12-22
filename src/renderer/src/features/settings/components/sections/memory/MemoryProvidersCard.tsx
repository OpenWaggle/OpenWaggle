import type {
  MemoryProvidersPage,
  MemoryProvidersUpdate,
  MemoryProviderView,
} from '@shared/types/memory-providers'
import { useNavigate } from '@tanstack/react-router'
import { Blocks, Copy } from 'lucide-react'
import { lazy, type ReactNode, Suspense, useId, useState } from 'react'
import {
  type ExtensionsPageRequest,
  useExtensionsPageRequestStore,
} from '@/features/settings/state/extensions-page-request-store'
import { usePreferencesStore } from '@/features/settings/state/preferences-store'
import { ipcFailureMessage } from '@/shared/lib/ipc-error-message'
import { createRendererLogger } from '@/shared/lib/logger'
import { Button } from '@/shared/ui/Button'
import { Select } from '@/shared/ui/Select'
import { MemoryProviderRow } from './MemoryProviderRow'
import { COMB_PROVIDER_KEY, copyableProviders, writableProviders } from './memory-providers-format'
import { useNotesCopy } from './use-copy-notes'
import { useMemoryProviders, useUpdateMemoryProviders } from './use-memory-notes'

const logger = createRendererLogger('settings/memory')

const CopyNotesDialog = lazy(() =>
  import('./CopyNotesDialog').then((module) => ({ default: module.CopyNotesDialog })),
)

const MEMORY_EXTENSIONS: ExtensionsPageRequest = { tab: 'browse', filter: 'memory' }

/** Opens the Extensions page as `request` asks: Browse on Memory, or one extension's details. */
function useOpenExtensions() {
  const navigate = useNavigate()
  const open = useExtensionsPageRequestStore((state) => state.open)
  return (request: ExtensionsPageRequest) => {
    open(request)
    void navigate({ to: '/pages/$page', params: { page: 'extensions' } })
  }
}

/** "Save new notes to", with the read-write providers that are on. */
function SaveDestination(props: {
  readonly page: MemoryProvidersPage
  readonly busy: boolean
  readonly onChoose: (providerKey: string) => void
}) {
  const limit = usePreferencesStore((state) => state.settings.memoryAlwaysLoadedLimit)
  const id = useId()
  const options = writableProviders(props.page)
  const known = options.some((provider) => provider.key === props.page.saveDestination)
  return (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-1 rounded-lg border border-border bg-bg px-4 py-2.5">
      <label htmlFor={id} className="text-xs font-medium text-text-primary">
        Save new notes to
      </label>
      <Select
        id={id}
        selectSize="xs"
        value={props.page.saveDestination}
        disabled={props.busy}
        onChange={(event) => props.onChoose(event.target.value)}
      >
        {known ? null : (
          <option value={props.page.saveDestination} disabled>
            A provider that is not installed
          </option>
        )}
        {options.map((provider) => (
          <option key={provider.key} value={provider.key}>
            {provider.name}
          </option>
        ))}
      </Select>
      <span className="text-xs text-text-tertiary">
        Pinned notes from all of them share the {String(limit)}-token always-loaded limit.
      </span>
    </div>
  )
}

/**
 * The copy's state and reads stay with the page, so the dialog's own chunk holds only its view
 * and reaches no query module of the startup graph.
 */
function CopyDialogHost(props: {
  readonly providers: readonly MemoryProviderView[]
  readonly destination: string
  readonly onClose: () => void
}) {
  const controls = useNotesCopy(props.providers, props.destination)
  return (
    <Suspense fallback={null}>
      <CopyNotesDialog controls={controls} providers={props.providers} onClose={props.onClose} />
    </Suspense>
  )
}

function FindMemoryExtensions(props: { readonly onOpen: () => void }) {
  return (
    <Button
      variant="link"
      size="none"
      className="text-xs"
      leftIcon={<Blocks className="size-3.5" aria-hidden="true" />}
      onClick={props.onOpen}
    >
      Find memory extensions
    </Button>
  )
}

/** Sends one change; a refusal or failure is shown in a sentence and nothing changes. */
function useProviderChanges() {
  const update = useUpdateMemoryProviders()
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState<string | null>(null)
  async function send(change: MemoryProvidersUpdate) {
    setBusy(true)
    setMessage(null)
    try {
      const result = await update(change)
      if (result.kind === 'refused') setMessage(result.message)
    } catch (cause) {
      logger.warn('A Memory provider change failed', { error: String(cause) })
      setMessage(
        ipcFailureMessage(cause, 'Nothing changed: the Memory providers could not be reached.'),
      )
    } finally {
      setBusy(false)
    }
  }
  return { busy, message, send: (change: MemoryProvidersUpdate) => void send(change) }
}

function ProvidersBody(props: {
  readonly page: MemoryProvidersPage
  readonly combSetup: ReactNode
}) {
  const { page } = props
  const changes = useProviderChanges()
  const openExtensions = useOpenExtensions()
  const [copying, setCopying] = useState(false)
  const extensions = page.providers.filter((provider) => provider.key !== COMB_PROVIDER_KEY)
  const copyable = copyableProviders(page)
  const row = (provider: MemoryProviderView) => (
    <MemoryProviderRow
      key={provider.key}
      provider={provider}
      busy={changes.busy}
      combSetup={props.combSetup}
      onSetEnabled={(enabled) =>
        changes.send({ operation: 'set-enabled', providerKey: provider.key, enabled })
      }
      onManage={(extensionId) => openExtensions({ tab: 'installed', extensionId })}
    />
  )
  return (
    <>
      {page.providers.length > 1 ? (
        <SaveDestination
          page={page}
          busy={changes.busy}
          onChoose={(providerKey) => changes.send({ operation: 'set-destination', providerKey })}
        />
      ) : null}
      {changes.message ? (
        <p role="alert" className="text-xs text-error-text">
          {changes.message}
        </p>
      ) : null}
      <ul className="flex flex-col gap-2">{page.providers.map(row)}</ul>
      {extensions.length === 0 ? (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-dashed border-border px-4 py-2.5 text-xs text-text-tertiary">
          <span>Memory extensions you install show up here, such as the Obsidian vault.</span>
          <FindMemoryExtensions onOpen={() => openExtensions(MEMORY_EXTENSIONS)} />
        </div>
      ) : (
        <div className="flex flex-wrap items-center justify-between gap-2">
          <FindMemoryExtensions onOpen={() => openExtensions(MEMORY_EXTENSIONS)} />
          {copyable.length > 1 ? (
            <Button
              size="xs"
              leftIcon={<Copy className="size-3.5" aria-hidden="true" />}
              onClick={() => setCopying(true)}
            >
              Copy notes…
            </Button>
          ) : null}
        </div>
      )}
      {copying ? (
        <CopyDialogHost
          providers={copyable}
          destination={page.saveDestination}
          onClose={() => setCopying(false)}
        />
      ) : null}
    </>
  )
}

/**
 * Memory providers (ADR 0097; maintainer's picks: switches, several on with one that saves): Comb
 * and every extension Memory provider, each with its switch, where new notes go, links to find and
 * manage memory extensions, and Copy notes between two providers.
 */
export function MemoryProvidersCard(props: { readonly combSetup: ReactNode }) {
  const providers = useMemoryProviders()
  return (
    <section
      aria-label="Memory providers"
      className="flex flex-col gap-3 rounded-lg border border-border bg-bg-secondary/30 p-4"
    >
      <div className="flex flex-col gap-0.5">
        <h3 className="text-sm font-semibold text-text-primary">Memory providers</h3>
        <p className="text-xs text-text-tertiary">
          The agent reads and searches every provider that is on. New notes go to one of them.
        </p>
      </div>
      {providers.isPending ? (
        <p className="text-xs text-text-tertiary">Loading Memory providers…</p>
      ) : null}
      {providers.isError ? (
        <div role="alert" className="flex items-center gap-3 text-xs text-error-text">
          The Memory providers could not be read.
          <Button size="xs" onClick={() => void providers.refetch()}>
            Try again
          </Button>
        </div>
      ) : null}
      {providers.data ? <ProvidersBody page={providers.data} combSetup={props.combSetup} /> : null}
    </section>
  )
}
