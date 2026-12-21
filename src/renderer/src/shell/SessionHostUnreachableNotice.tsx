import type { SessionHostConnectionState } from '@shared/types/session-host-connection'
import { Unplug } from 'lucide-react'
import { useEffect, useState } from 'react'
import { cn } from '@/shared/lib/cn'
import { api } from '@/shared/lib/ipc'
import { createRendererLogger } from '@/shared/lib/logger'

const logger = createRendererLogger('session-host-connection')

/** How long the window must have lost its Host before it says so: a restart takes under a second. */
export const SESSION_HOST_UNREACHABLE_NOTICE_DELAY_MS = 5_000

export const SESSION_HOST_UNREACHABLE_MESSAGE =
  "OpenWaggle can't reach its Session Host. Reconnecting…"

/**
 * Whether the window has been unable to reach its Session Host for the notice's delay. Main
 * publishes the state (`app:session-host-connection-changed`); one read covers a window that
 * mounted after the last change.
 */
function useSessionHostUnreachable() {
  const [connection, setConnection] = useState<SessionHostConnectionState>({ status: 'connected' })
  const [shownSince, setShownSince] = useState<number | null>(null)

  useEffect(() => {
    let changed = false
    const unsubscribe = api.onSessionHostConnectionChanged((next) => {
      changed = true
      setConnection(next)
    })
    api.getSessionHostConnection().then(
      (current) => {
        if (!changed) setConnection(current)
      },
      (error: unknown) =>
        logger.warn('Could not read the Session Host connection state.', { error }),
    )
    return unsubscribe
  }, [])

  useEffect(() => {
    if (connection.status !== 'unreachable') return
    const { since } = connection
    const timer = setTimeout(
      () => setShownSince(since),
      Math.max(0, since + SESSION_HOST_UNREACHABLE_NOTICE_DELAY_MS - Date.now()),
    )
    return () => clearTimeout(timer)
  }, [connection])

  return connection.status === 'unreachable' && shownSince === connection.since
}

interface SessionHostUnreachableNoticeProps {
  /** Settings has no app header, so the notice goes under its content, as the desktop tools one. */
  readonly placement: 'top' | 'bottom'
}

/**
 * Says the window lost its Session Host, while it reconnects (QA round 5 of #599: nothing said so,
 * and a Run kept showing Working). It has no action, and it goes once the Host answers again.
 */
export function SessionHostUnreachableNotice({ placement }: SessionHostUnreachableNoticeProps) {
  const unreachable = useSessionHostUnreachable()
  // The live region exists before the notice does, so its text is announced when it appears.
  return (
    <div role="status" className="contents">
      {unreachable ? (
        <section
          aria-label="Session Host connection"
          className={cn(
            'flex shrink-0 items-start gap-3 border-warning/30 bg-warning/8 px-4 py-2.5 text-sm text-text-secondary',
            placement === 'top' ? 'border-b' : 'border-t',
          )}
        >
          <Unplug aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-warning" />
          <p className="min-w-0 flex-1 break-words">{SESSION_HOST_UNREACHABLE_MESSAGE}</p>
        </section>
      ) : null}
    </div>
  )
}
