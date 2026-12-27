import type { StaleSessionHostState } from '@shared/types/session-host-restart'
import { useEffect, useState } from 'react'
import { api } from '@/shared/lib/ipc'
import { createRendererLogger } from '@/shared/lib/logger'

const logger = createRendererLogger('session-host-restart')

const NOT_STALE: StaleSessionHostState = { stale: false, restart: { state: 'idle' } }

/**
 * Whether this computer's Session Host is stale and how far a restart got (ADR 0110), read once
 * and then followed as main publishes it. Main checks the Host and owns the restart, so every
 * window and Settings show the same.
 */
export function useStaleSessionHost() {
  const [state, setState] = useState<StaleSessionHostState>(NOT_STALE)

  useEffect(() => {
    // A change that lands before the first read answers is newer; the read must not undo it.
    let changed = false
    const unsubscribe = api.onStaleSessionHostChanged((next) => {
      changed = true
      setState(next)
    })
    api.getStaleSessionHost().then(
      (current) => {
        if (!changed) setState(current)
      },
      (error: unknown) =>
        logger.warn('Could not read whether the Session Host is stale.', { error: String(error) }),
    )
    return unsubscribe
  }, [])

  return state
}

/** Restart Session Host: main asks about active Runs and reports the outcome as a state change. */
export function requestSessionHostRestart() {
  api.restartSessionHost().catch((error: unknown) => {
    logger.warn('Restart Session Host failed.', { error: String(error) })
  })
}
