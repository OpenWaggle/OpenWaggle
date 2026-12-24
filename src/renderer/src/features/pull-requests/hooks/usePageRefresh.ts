import { useState } from 'react'
import {
  useRefreshChangeRequest,
  useRefreshChangeRequestLists,
} from '@/queries/change-request-refresh'
import { ipcErrorMessage } from '@/shared/lib/ipc-error-message'
import { useUIStore } from '@/shell/ui-store'

/**
 * The page's Refresh: the lists and the Sidebar's figure, and the open request when there is one,
 * read again past the Host's cache. `running` holds until both reads settle. A read that fails
 * shows its own failure where it is drawn; a refresh that rejects says so in an error toast.
 */
export function usePageRefresh(selected: string | null) {
  const refreshLists = useRefreshChangeRequestLists()
  const refreshRequest = useRefreshChangeRequest()
  const showToast = useUIStore((state) => state.showToast)
  const [running, setRunning] = useState(false)

  async function refresh() {
    if (running) return
    setRunning(true)
    const reads = [refreshLists(), ...(selected === null ? [] : [refreshRequest(selected)])]
    const settled = await Promise.allSettled(reads)
    setRunning(false)
    const failed = settled.find((read) => read.status === 'rejected')
    if (failed !== undefined) {
      showToast(`Refresh failed: ${ipcErrorMessage(failed.reason)}`, 'error')
    }
  }

  return { running, refresh }
}
