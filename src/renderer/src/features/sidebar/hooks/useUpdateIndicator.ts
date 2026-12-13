import { useState } from 'react'
import { useUpdateStatus } from '@/shared/hooks/useUpdateStatus'
import { nextUpdateIndicator, updateIndicator } from '../lib/update-indicator'

/** The update the sidebar footer shows, or null; the header reads it while the sidebar is hidden. */
export function useUpdateIndicator() {
  const status = useUpdateStatus()
  const [shown, setShown] = useState(() => ({ status, indicator: updateIndicator(status) }))
  if (shown.status === status) return shown.indicator
  // Each broadcast is a new object, so this runs once per status, during render.
  const indicator = nextUpdateIndicator(shown.indicator, status)
  setShown({ status, indicator })
  return indicator
}
