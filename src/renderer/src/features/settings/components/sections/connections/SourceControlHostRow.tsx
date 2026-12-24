import { match } from '@openwaggle/ts-match'
import {
  type SourceControlHostChoice,
  type SourceControlHostEntry,
  sourceControlSignInCommand,
} from '@shared/types/git'
import { useState } from 'react'
import { sessionTerminalShell } from '@/shared/lib/terminal-shell'
import { Button } from '@/shared/ui/Button'
import { CopyableCommand } from '@/shared/ui/CopyableCommand'
import { Select } from '@/shared/ui/Select'
import { SourceControlHostMeta } from './SourceControlHostMeta'
import {
  type HostTokenChange,
  HostTokenButtons,
  HostTokenRemoval,
  type TokenFocusReturn,
  useHostTokenChange,
} from './SourceControlHostToken'
import { SourceControlTokenForm } from './SourceControlTokenForm'
import { SOURCE_CONTROL_HOST_CHOICES } from './source-control-providers'
import { useSourceControlConfigure } from './use-source-control-configure'

function hostChoice(value: string) {
  return SOURCE_CONTROL_HOST_CHOICES.find((option) => option.id === value)?.id ?? null
}

type SourceControlConfigure = ReturnType<typeof useSourceControlConfigure>

function SourceControlProviderSelect({
  entry,
  configure,
}: {
  readonly entry: SourceControlHostEntry
  readonly configure: SourceControlConfigure
}) {
  const { configureOrToast, pending } = configure
  const choice: SourceControlHostChoice | '' = entry.unsupported
    ? 'unsupported'
    : (entry.provider ?? '')
  return (
    <Select
      selectSize="xs"
      className="@max-2xl/hosts:ml-2"
      aria-label={`Provider for ${entry.host}`}
      value={choice}
      aria-disabled={pending ? true : undefined}
      onChange={(event) => {
        // aria-disabled keeps keyboard focus here while a change is saving.
        if (pending) return
        const next = hostChoice(event.target.value)
        if (next !== null && next !== choice) {
          configureOrToast({ kind: 'set-host-provider', host: entry.host, provider: next })
        }
      }}
    >
      {choice === '' ? <option value="">Choose…</option> : null}
      {SOURCE_CONTROL_HOST_CHOICES.map((option) => (
        <option key={option.id} value={option.id}>
          {option.label}
        </option>
      ))}
    </Select>
  )
}

function SourceControlSignInButton({
  entry,
  expanded,
  onToggle,
}: {
  readonly entry: SourceControlHostEntry
  readonly expanded: boolean
  readonly onToggle: () => void
}) {
  const signedIn = entry.accounts.length > 0
  return (
    <Button
      variant="ghost"
      size="xs"
      aria-label={signedIn ? `Add account for ${entry.host}` : `Sign in to ${entry.host}`}
      aria-expanded={expanded}
      onClick={onToggle}
    >
      {signedIn ? 'Add account' : 'Sign in'}
    </Button>
  )
}

function SourceControlForgetButton({
  host,
  configure,
}: {
  readonly host: string
  readonly configure: SourceControlConfigure
}) {
  const { configureOrToast, pending } = configure
  return (
    <Button
      variant="ghost"
      size="xs"
      aria-label={`Forget ${host}`}
      aria-disabled={pending ? true : undefined}
      onClick={() => {
        if (!pending) configureOrToast({ kind: 'set-host-provider', host, provider: null })
      }}
    >
      Forget
    </Button>
  )
}

type RowPanel = 'token' | 'remove' | 'sign-in' | null

/** What opens under the row's controls: the token field, the removal question, or the sign-in. */
function SourceControlHostPanel({
  entry,
  panel,
  change,
  onClose,
}: {
  readonly entry: SourceControlHostEntry
  readonly panel: RowPanel
  readonly change: HostTokenChange
  readonly onClose: (focusReturn: TokenFocusReturn) => void
}) {
  const provider = entry.provider
  if (provider === null || panel === null) return null
  return match(panel)
    .with('token', () => (
      <SourceControlTokenForm
        target={{ host: entry.host, provider }}
        replacing={(entry.credential?.savedTokenAt ?? null) !== null}
        change={change}
        onClose={() => onClose('edit')}
      />
    ))
    .with('remove', () => (
      <HostTokenRemoval
        host={entry.host}
        change={change}
        // After a removal the row offers Add token, which takes focus in Remove token's place.
        onClose={(removed) => onClose(removed ? 'edit' : 'remove')}
      />
    ))
    .with('sign-in', () => (
      <div className="mt-3 space-y-1.5">
        <p className="text-xs leading-5 text-text-tertiary">
          Run this in a terminal, then come back.
        </p>
        <CopyableCommand
          command={sourceControlSignInCommand(provider, entry.host, sessionTerminalShell())}
        />
      </div>
    ))
    .exhaustive()
}

export function SourceControlHostRow({ entry }: { readonly entry: SourceControlHostEntry }) {
  const configure = useSourceControlConfigure()
  const [panel, setPanel] = useState<RowPanel>(null)
  const [focusReturn, setFocusReturn] = useState<TokenFocusReturn>(null)
  const provider = entry.provider
  const tokenTarget =
    provider !== null && (entry.credential ?? null) !== null ? { host: entry.host, provider } : null
  const change = useHostTokenChange(tokenTarget)
  const tokenPanelOpen = panel === 'token' || panel === 'remove'
  // A token panel left open when the host stops taking a token (its provider changed) is not
  // drawn: its Save would have nothing to save to.
  const shownPanel = tokenPanelOpen && tokenTarget === null ? null : panel
  return (
    <li aria-label={entry.host} className="border-b border-border px-5 py-3 last:border-b-0">
      {/*
        Narrow lists stack the name, what it signs in with and the controls. Wider ones put the
        controls beside the name and give the second line the row's whole width under both, so it
        is not squeezed into the room the controls leave.
      */}
      <div className="flex flex-col @2xl/hosts:flex-row @2xl/hosts:flex-wrap @2xl/hosts:items-center @2xl/hosts:gap-x-4">
        <div
          className="min-w-0 truncate text-xs font-medium text-text-primary @2xl/hosts:flex-1"
          title={entry.host}
        >
          {entry.host}
        </div>
        <SourceControlHostMeta
          entry={entry}
          className="@2xl/hosts:order-last @2xl/hosts:basis-full"
        />
        {/*
          Stacked, the group starts 8px left so a ghost button that wraps to the start of a line
          lines its words up with the host name; the select, first, moves back in.
        */}
        <div className="flex flex-wrap items-center gap-2 @max-2xl/hosts:mt-2 @max-2xl/hosts:-ml-2">
          <SourceControlProviderSelect entry={entry} configure={configure} />
          {tokenTarget !== null && !tokenPanelOpen ? (
            <HostTokenButtons
              host={entry.host}
              saved={(entry.credential?.savedTokenAt ?? null) !== null}
              focusReturn={focusReturn}
              onFocused={() => setFocusReturn(null)}
              onOpen={setPanel}
            />
          ) : null}
          {provider !== null && entry.cliInstalled ? (
            <SourceControlSignInButton
              entry={entry}
              expanded={panel === 'sign-in'}
              onToggle={() => setPanel((open) => (open === 'sign-in' ? null : 'sign-in'))}
            />
          ) : null}
          {isForgettable(entry) ? (
            <SourceControlForgetButton host={entry.host} configure={configure} />
          ) : null}
        </div>
      </div>
      <SourceControlHostPanel
        entry={entry}
        panel={shownPanel}
        change={change}
        onClose={(next) => {
          setPanel(null)
          setFocusReturn(next)
        }}
      />
      {tokenTarget === null ? null : (
        <p role="status" className="sr-only">
          {change.announcement}
        </p>
      )}
    </li>
  )
}

/**
 * Forget clears the user's own choice and what OpenWaggle detected. A public host, a CLI sign-in,
 * or a project declaration would decide the same provider again, so Forget is not offered there.
 */
function isForgettable(entry: SourceControlHostEntry) {
  return entry.unsupported || entry.source === 'user-choice' || entry.source === 'remote-refs'
}
