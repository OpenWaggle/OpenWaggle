import type { SessionHostConnectionState } from '@shared/types/session-host-connection'
import { Unplug } from 'lucide-react'
import { lazy, Suspense, useEffect, useState } from 'react'
import { api } from '@/shared/lib/ipc'
import { createRendererLogger } from '@/shared/lib/logger'

// Loaded once a notice shows, which a healthy window never does.
const LazyFloatingNoticeCard = lazy(() =>
  import('./FloatingNoticeCard').then((module) => ({ default: module.FloatingNoticeCard })),
)

const logger = createRendererLogger('session-host-connection')

/** How long the window must have lost its Host before it says so: a restart takes under a second. */
export const SESSION_HOST_UNREACHABLE_NOTICE_DELAY_MS = 5_000

export const SESSION_HOST_UNREACHABLE_MESSAGE =
  "OpenWaggle can't reach its Session Host. Reconnecting…"

/**
 * Whether the window has been unable to reach its Session Host for the notice's delay. Main
 * publishes the state (`app:session-host-connection-changed`); one read covers a window that
 * mounted after the last change. `close` hides it until the next time the Host is lost.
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

  return {
    unreachable: connection.status === 'unreachable' && shownSince === connection.since,
    close: () => setShownSince(null),
  }
}

/**
 * Says the window lost its Session Host, while it reconnects (QA round 5 of #599: nothing said so,
 * and a Run kept showing Working). It has no action, and it goes once the Host answers again.
 */
export function SessionHostUnreachableNotice() {
  const { unreachable, close } = useSessionHostUnreachable()
  // The live region exists before the notice does, so its text is announced when it appears.
  return (
    <div role="status" className="contents">
      {unreachable ? (
        <Suspense fallback={null}>
          <LazyFloatingNoticeCard
            label="Session Host connection"
            tone="warning"
            icon={<Unplug aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-warning" />}
            close={{ onClose: close }}
          >
            <p className="break-words">{SESSION_HOST_UNREACHABLE_MESSAGE}</p>
          </LazyFloatingNoticeCard>
        </Suspense>
      ) : null}
    </div>
  )
}
