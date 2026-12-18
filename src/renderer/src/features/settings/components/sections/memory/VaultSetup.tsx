import { DEFAULT_MEMORY_VAULT_AGENT_FOLDER, type MemoryVaultSettings } from '@shared/types/memory'
import { FolderOpen, X } from 'lucide-react'
import { useState } from 'react'
import { usePreferencesStore } from '@/features/settings/state/preferences-store'
import { api } from '@/shared/lib/ipc'
import { ipcFailureMessage } from '@/shared/lib/ipc-error-message'
import { createRendererLogger } from '@/shared/lib/logger'
import { tildifyPath } from '@/shared/lib/tildify-path'
import { Button } from '@/shared/ui/Button'
import { TextInput } from '@/shared/ui/TextInput'
import { vaultFolderInput } from './memory-provider-options'
import { useRefreshMemoryNotes } from './use-memory-notes'

const logger = createRendererLogger('settings/memory')

/** Folders Obsidian keeps for itself, which the agent never reads (ADR 0090). */
const ALWAYS_LEFT_OUT = ['.obsidian/', '.trash/'] as const

/** Saves a vault setting and reads the notes again; a failure is a sentence for the person. */
function useVaultWrite() {
  const setVault = usePreferencesStore((state) => state.setMemoryVault)
  const refreshNotes = useRefreshMemoryNotes()
  const [error, setError] = useState<string | null>(null)
  function fail(message: string) {
    return (cause: unknown) => {
      logger.warn(message, { error: String(cause) })
      setError(ipcFailureMessage(cause, message))
    }
  }
  return {
    error,
    setError,
    fail,
    save: (patch: Partial<MemoryVaultSettings>) => {
      setError(null)
      void setVault(patch)
        .then(refreshNotes)
        .catch(fail('The setting could not be saved. Try again.'))
    },
  }
}

function SetupRow(props: {
  readonly label: string
  readonly description: string
  readonly children: React.ReactNode
}) {
  return (
    <div className="flex flex-col gap-2 border-t border-border px-5 py-3 first:border-t-0">
      <div className="flex flex-col gap-0.5">
        <span className="text-xs font-medium text-text-primary">{props.label}</span>
        <span className="text-xs text-text-tertiary">{props.description}</span>
      </div>
      {props.children}
    </div>
  )
}

function VaultFolderRow(props: {
  readonly vault: MemoryVaultSettings
  readonly write: ReturnType<typeof useVaultWrite>
}) {
  const { folder } = props.vault
  const { write } = props
  function choose() {
    write.setError(null)
    void api
      .selectMemoryFolder({ kind: 'vault' })
      .then((chosen) => {
        if (chosen !== null) write.save({ folder: chosen })
      })
      .catch(write.fail('The vault could not be chosen.'))
  }
  function open() {
    if (folder === null) return
    write.setError(null)
    void api.openPath(folder).catch(write.fail('The vault could not be opened.'))
  }
  return (
    <SetupRow
      label="Vault"
      description="The folder of your Obsidian vault. OpenWaggle reads its files directly; Obsidian need not be open."
    >
      <div className="flex flex-wrap items-center gap-3">
        {folder === null ? (
          <span className="flex-1 text-xs text-text-tertiary">No vault chosen yet.</span>
        ) : (
          <code
            className="min-w-0 flex-1 truncate font-mono text-xs text-text-secondary"
            title={folder}
          >
            {tildifyPath(folder)}
          </code>
        )}
        {folder === null ? null : (
          <Button size="xs" leftIcon={<FolderOpen className="size-3.5" />} onClick={open}>
            Open folder
          </Button>
        )}
        <Button size="xs" onClick={choose}>
          {folder === null ? 'Choose vault…' : 'Change vault…'}
        </Button>
      </div>
    </SetupRow>
  )
}

function AgentFolderRow(props: {
  readonly vault: MemoryVaultSettings
  readonly write: ReturnType<typeof useVaultWrite>
}) {
  const { agentFolder } = props.vault
  const { write } = props
  // Null while the person is not typing: the field shows the saved folder.
  const [draft, setDraft] = useState<string | null>(null)
  function commit() {
    if (draft === null) return
    const next = vaultFolderInput(draft)
    if (next === null) {
      write.setError('Name a folder inside the vault that is not hidden, such as OpenWaggle.')
      return
    }
    setDraft(null)
    if (next !== agentFolder) write.save({ agentFolder: next })
  }
  return (
    <SetupRow
      label="The agent's folder"
      description="The agent writes its own pages here, and changes or removes only those. Changing it moves no page."
    >
      <TextInput
        aria-label="The agent's folder"
        inputSize="sm"
        monospace
        className="max-w-80"
        placeholder={DEFAULT_MEMORY_VAULT_AGENT_FOLDER}
        value={draft ?? agentFolder}
        onChange={(event) => setDraft(event.target.value)}
        onBlur={commit}
        onKeyDown={(event) => {
          if (event.key === 'Enter') commit()
          if (event.key === 'Escape') setDraft(null)
        }}
      />
    </SetupRow>
  )
}

function LeftOutRow(props: {
  readonly vault: MemoryVaultSettings
  readonly write: ReturnType<typeof useVaultWrite>
}) {
  const { folder, excludedFolders } = props.vault
  const { write } = props
  function add() {
    if (folder === null) return
    write.setError(null)
    void api
      .selectMemoryFolder({ kind: 'in-vault', vault: folder })
      .then((chosen) => {
        if (chosen !== null && !excludedFolders.includes(chosen)) {
          write.save({ excludedFolders: [...excludedFolders, chosen] })
        }
      })
      .catch(write.fail('The folder could not be chosen.'))
  }
  return (
    <SetupRow
      label="Left out"
      description="Private pages are searchable until you leave their folder out. The agent never reads a left-out folder, or a page marked openwaggle: never."
    >
      <ul aria-label="Left-out folders" className="flex flex-col gap-1">
        {ALWAYS_LEFT_OUT.map((name) => (
          <li key={name} className="flex items-center gap-2 text-xs">
            <code className="font-mono text-text-secondary">{name}</code>
            <span className="text-text-tertiary">always left out</span>
          </li>
        ))}
        {excludedFolders.map((name) => (
          <li key={name} className="flex items-center gap-2 text-xs">
            <code className="font-mono text-text-secondary">{name}/</code>
            <Button
              variant="ghost"
              size="icon-sm"
              aria-label={`Stop leaving out ${name}`}
              title={`Stop leaving out ${name}`}
              onClick={() =>
                write.save({ excludedFolders: excludedFolders.filter((kept) => kept !== name) })
              }
            >
              <X className="size-3.5" />
            </Button>
          </li>
        ))}
      </ul>
      <div>
        <Button size="xs" disabled={folder === null} onClick={add}>
          Leave out a folder…
        </Button>
      </div>
    </SetupRow>
  )
}

/**
 * The Obsidian vault's setup (#622 decision 24, ADR 0090): the vault folder, never created; the
 * agent's folder; and the left-out folders, beside the line that says private pages are
 * searchable until left out. Before the vault is in use, a button switches to it.
 */
export function VaultSetup(props: { readonly active: boolean; readonly onUse: () => void }) {
  const vault = usePreferencesStore((state) => state.settings.memoryVault)
  const write = useVaultWrite()
  return (
    <section aria-label="Obsidian vault setup" className="rounded-lg border border-border bg-bg">
      <VaultFolderRow vault={vault} write={write} />
      <AgentFolderRow vault={vault} write={write} />
      <LeftOutRow vault={vault} write={write} />
      {props.active ? null : (
        <div className="flex items-center justify-end gap-3 border-t border-border px-5 py-3">
          {vault.folder === null ? (
            <span className="text-xs text-text-tertiary">Choose your vault first.</span>
          ) : null}
          <Button
            variant="primary"
            size="xs"
            disabled={vault.folder === null}
            onClick={props.onUse}
          >
            Keep notes in this vault
          </Button>
        </div>
      )}
      {write.error ? (
        <p role="alert" className="border-t border-border px-5 py-2 text-xs text-error-text">
          {write.error}
        </p>
      ) : null}
    </section>
  )
}
