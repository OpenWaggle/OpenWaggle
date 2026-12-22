import { match } from '@diegogbrisa/ts-match'
import type {
  ProviderCredentialInUse,
  SourceControlConfigureResult,
  SourceControlHostCredentialState,
  SourceControlProviderId,
} from '@shared/types/git'
import { useQueryClient } from '@tanstack/react-query'
import { useState } from 'react'
import { removeSourceControlHostToken, saveSourceControlHostToken } from '@/queries/source-control'
import { ipcFailureMessage } from '@/shared/lib/ipc-error-message'
import { Button } from '@/shared/ui/Button'
import { TextInput } from '@/shared/ui/TextInput'

/** The credential a host uses now, in the person's words; never the token. */
function credentialInUseLabel(inUse: ProviderCredentialInUse | null) {
  if (inUse === null) return 'No credential yet'
  return match(inUse)
    .with({ source: 'settings' }, ({ account }) =>
      account === null ? 'Using a saved token' : `Using a saved token for @${account}`,
    )
    .with({ source: 'environment' }, ({ variable, account }) =>
      account === null
        ? `Using ${variable} from the environment`
        : `Using ${variable} from the environment for @${account}`,
    )
    .with({ source: 'cli' }, ({ cli, account }) =>
      account === null ? `Using the active ${cli} account` : `Using ${cli} account ${account}`,
    )
    .exhaustive()
}

function savedAtTitle(savedAt: number) {
  return `Saved ${new Date(savedAt).toLocaleString()}`
}

interface TokenTarget {
  readonly host: string
  readonly provider: SourceControlProviderId
}

/** Runs one token change in the Host, keeping its refusal for the row to show. */
function useTokenChange() {
  const queryClient = useQueryClient()
  const [pending, setPending] = useState(false)
  const [failure, setFailure] = useState<string | null>(null)

  const run = async (change: () => Promise<SourceControlConfigureResult>, fallback: string) => {
    setPending(true)
    setFailure(null)
    try {
      const result = await change()
      if (!result.ok) setFailure(result.message)
      return result.ok
    } catch (cause) {
      setFailure(ipcFailureMessage(cause, fallback))
      return false
    } finally {
      setPending(false)
    }
  }

  return {
    pending,
    failure,
    clearFailure: () => setFailure(null),
    save: (target: TokenTarget, token: string) =>
      run(
        () => saveSourceControlHostToken(queryClient, { ...target, token }),
        'Could not save the token.',
      ),
    remove: (target: TokenTarget) =>
      run(() => removeSourceControlHostToken(queryClient, target), 'Could not remove the token.'),
  }
}

type TokenChange = ReturnType<typeof useTokenChange>

function TokenForm({
  target,
  replacing,
  change,
  onDone,
}: {
  readonly target: TokenTarget
  readonly replacing: boolean
  readonly change: TokenChange
  readonly onDone: () => void
}) {
  // Holds only what the person types: a saved token is never sent back to the window.
  const [value, setValue] = useState('')
  const token = value.trim()
  const submit = async () => {
    if (token.length === 0 || change.pending) return
    if (await change.save(target, token)) {
      setValue('')
      onDone()
    }
  }
  return (
    <form
      className="flex items-center gap-2"
      onSubmit={(event) => {
        event.preventDefault()
        void submit()
      }}
    >
      <TextInput
        type="password"
        inputSize="sm"
        monospace
        autoFocus
        autoComplete="off"
        spellCheck={false}
        aria-label={`Token for ${target.host}`}
        placeholder={replacing ? 'Paste a new token to replace the saved one' : 'Paste a token'}
        value={value}
        onChange={(event) => {
          setValue(event.target.value)
          // A refusal is about the token it refused, not the one being typed now.
          change.clearFailure()
        }}
      />
      <Button type="submit" variant="secondary" disabled={change.pending || token.length === 0}>
        Save
      </Button>
      <Button
        type="button"
        variant="ghost"
        onClick={() => {
          change.clearFailure()
          onDone()
        }}
      >
        Cancel
      </Button>
    </form>
  )
}

function TokenButtons({
  target,
  saved,
  change,
  onEdit,
}: {
  readonly target: TokenTarget
  readonly saved: boolean
  readonly change: TokenChange
  readonly onEdit: () => void
}) {
  if (!saved) {
    return (
      <Button
        variant="ghost"
        size="xs"
        aria-label={`Add a token for ${target.host}`}
        onClick={onEdit}
      >
        Add token
      </Button>
    )
  }
  return (
    <>
      <Button
        variant="ghost"
        size="xs"
        aria-label={`Replace the token for ${target.host}`}
        onClick={onEdit}
      >
        Replace
      </Button>
      <Button
        variant="ghost"
        size="xs"
        aria-label={`Remove the token for ${target.host}`}
        aria-disabled={change.pending ? true : undefined}
        onClick={() => {
          if (!change.pending) void change.remove(target)
        }}
      >
        Remove
      </Button>
    </>
  )
}

/**
 * A GitHub host's Provider credential (ADR 0098): the source in use now, and a token to paste,
 * replace or remove. The Session Host stores the token; this row only learns that one is saved.
 */
export function SourceControlHostToken({
  host,
  provider,
  credential,
}: {
  readonly host: string
  readonly provider: SourceControlProviderId
  readonly credential: SourceControlHostCredentialState
}) {
  const change = useTokenChange()
  const [editing, setEditing] = useState(false)
  const target = { host, provider }
  const saved = credential.savedTokenAt !== null
  return (
    <div className="space-y-2">
      <div className="flex items-center gap-3 text-xs">
        <span className="min-w-0 flex-1 truncate text-text-tertiary">
          {credentialInUseLabel(credential.inUse)}
        </span>
        {credential.savedTokenAt === null ? null : (
          <span className="text-text-secondary" title={savedAtTitle(credential.savedTokenAt)}>
            Token saved
          </span>
        )}
        <TokenButtons
          target={target}
          saved={saved}
          change={change}
          onEdit={() => setEditing((open) => !open)}
        />
      </div>
      {editing ? (
        <TokenForm
          target={target}
          replacing={saved}
          change={change}
          onDone={() => setEditing(false)}
        />
      ) : null}
      {change.failure ? (
        <p role="alert" className="text-xs text-error-text">
          {change.failure}
        </p>
      ) : null}
    </div>
  )
}
