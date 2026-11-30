import { useUpdateStatus } from '@/shared/hooks/useUpdateStatus'
import { updateIndicator } from '../lib/update-indicator'

/** The update the sidebar footer shows, or null; the header reads it while the sidebar is hidden. */
export function useUpdateIndicator() {
  return updateIndicator(useUpdateStatus())
}
