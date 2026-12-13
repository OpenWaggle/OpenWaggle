import type { UpdateStatus } from '@shared/types/updater'
import { useEffect, useState } from 'react'
import { api } from '@/shared/lib/ipc'
import { createRendererLogger } from '@/shared/lib/logger'

const logger = createRendererLogger('updater')

/** The auto-updater's current status, read once and then followed as main broadcasts it. */
export function useUpdateStatus() {
  const [status, setStatus] = useState<UpdateStatus>({ type: 'idle' })

  useEffect(() => {
    // A broadcast that lands before the first read answers is newer; the read must not undo it.
    let broadcastSeen = false
    const unsubscribe = api.onUpdateStatus((next) => {
      broadcastSeen = true
      setStatus(next)
    })
    api
      .getUpdateStatus()
      .then((current) => {
        if (!broadcastSeen) setStatus(current)
      })
      .catch((err: unknown) => {
        logger.warn('Failed to load update status', { error: String(err) })
      })
    return unsubscribe
  }, [])

  return status
}
