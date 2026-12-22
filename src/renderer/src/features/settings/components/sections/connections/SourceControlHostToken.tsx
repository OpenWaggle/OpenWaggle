import type { SourceControlConfigureResult, SourceControlProviderId } from '@shared/types/git'
import { useQueryClient } from '@tanstack/react-query'
import { Loader2 } from 'lucide-react'
import { type ReactNode, useState } from 'react'
import { removeSourceControlHostToken, saveSourceControlHostToken } from '@/queries/source-control'
import { ipcFailureMessage } from '@/shared/lib/ipc-error-message'
import { Button } from '@/shared/ui/Button'

export interface TokenTarget {
  readonly host: string
  readonly provider: SourceControlProviderId
}

type TokenAction = 'save' | 'remove'

/**
 * Runs one token change in the Host: what is running, the Host's refusal for the panel that asked,
 * and a result sentence for the row's always-mounted status region.
 */
export function useHostTokenChange(target: TokenTarget | null) {
  const queryClient = useQueryClient()
  const [pending, setPending] = useState<TokenAction | null>(null)
  const [failure, setFailure] = useState<string | null>(null)
  const [announcement, setAnnouncement] = useState('')

  const run = async (
    action: TokenAction,
    change: (to: TokenTarget) => Promise<SourceControlConfigureResult>,
    fallback: string,
  ) => {
    if (pending !== null || target === null) return false
    setPending(action)
    setFailure(null)
    setAnnouncement('')
    try {
      const result = await change(target)
      if (result.ok) setAnnouncement(action === 'save' ? 'Token saved.' : 'Token removed.')
      else setFailure(result.message)
      return result.ok
    } catch (cause) {
      setFailure(ipcFailureMessage(cause, fallback))
      return false
    } finally {
      setPending(null)
    }
  }

  return {
    pending,
    failure,
    announcement,
    clearFailure: () => setFailure(null),
    save: (token: string) =>
      run(
        'save',
        (to) => saveSourceControlHostToken(queryClient, { ...to, token }),
        'Could not save the token.',
      ),
    remove: () =>
      run(
        'remove',
        (to) => removeSourceControlHostToken(queryClient, to),
        'Could not remove the token.',
      ),
  }
}

export type HostTokenChange = ReturnType<typeof useHostTokenChange>

/** Which token button takes focus when it comes back, after its panel closes. */
export type TokenFocusReturn = 'edit' | 'remove' | null

/**
 * A button label that keeps its width while busy: the words stay in place, hidden, under a
 * spinner, so the row does not move when the Host answers.
 */
export function BusyLabel({
  busy,
  children,
}: {
  readonly busy: boolean
  readonly children: ReactNode
}) {
  return (
    <span className="relative inline-flex items-center justify-center">
      <span className={busy ? 'invisible' : undefined}>{children}</span>
      {busy ? <Loader2 aria-hidden="true" className="absolute size-3.5 animate-spin" /> : null}
    </span>
  )
}

/**
 * Add token, or Replace token and Remove token, in the row's controls. The panel each opens
 * takes their place, and the one that opened it takes focus again when the panel closes.
 */
export function HostTokenButtons({
  host,
  saved,
  focusReturn,
  onFocused,
  onOpen,
}: {
  readonly host: string
  readonly saved: boolean
  readonly focusReturn: TokenFocusReturn
  readonly onFocused: () => void
  readonly onOpen: (panel: 'token' | 'remove') => void
}) {
  return (
    <>
      <Button
        variant="ghost"
        size="xs"
        aria-label={saved ? `Replace token for ${host}` : `Add token for ${host}`}
        autoFocus={focusReturn === 'edit'}
        onBlur={onFocused}
        onClick={() => onOpen('token')}
      >
        {saved ? 'Replace token' : 'Add token'}
      </Button>
      {saved ? (
        <Button
          variant="ghost"
          size="xs"
          aria-label={`Remove token for ${host}`}
          autoFocus={focusReturn === 'remove'}
          onBlur={onFocused}
          onClick={() => onOpen('remove')}
        >
          Remove token
        </Button>
      ) : null}
    </>
  )
}

/** Asks before removing the saved token, which cannot be shown again. */
export function HostTokenRemoval({
  host,
  change,
  onClose,
}: {
  readonly host: string
  readonly change: HostTokenChange
  readonly onClose: (removed: boolean) => void
}) {
  const removing = change.pending === 'remove'
  return (
    <div
      role="group"
      aria-label={`Remove the token for ${host}`}
      aria-busy={removing}
      className="mt-3 space-y-2"
    >
      <p className="text-xs leading-5 text-text-secondary">
        Remove the saved token? It cannot be shown again. Requests then use a token variable or your{' '}
        <code className="text-text-primary">gh</code> sign-in.
      </p>
      <div className="flex flex-wrap items-center gap-2">
        <Button
          variant="danger"
          className="h-8 aria-disabled:cursor-progress"
          aria-disabled={removing ? true : undefined}
          onClick={() => {
            if (removing) return
            void change.remove().then((removed) => {
              if (removed) onClose(true)
            })
          }}
        >
          <BusyLabel busy={removing}>Remove token</BusyLabel>
        </Button>
        <Button
          variant="secondary"
          className="h-8 aria-disabled:cursor-progress aria-disabled:opacity-50"
          // The safe answer has focus, so a second Enter does not remove the token.
          autoFocus
          // A removal already sent cannot be called back.
          aria-disabled={removing ? true : undefined}
          onClick={() => {
            if (removing) return
            change.clearFailure()
            onClose(false)
          }}
        >
          Cancel
        </Button>
      </div>
      {change.failure ? <TokenFailure message={change.failure} /> : null}
    </div>
  )
}

/** The Host's refusal, announced, in the error role's text colour. */
export function TokenFailure({ id, message }: { readonly id?: string; readonly message: string }) {
  return (
    <p id={id} role="alert" className="basis-full text-xs leading-5 text-error-text">
      {message}
    </p>
  )
}
