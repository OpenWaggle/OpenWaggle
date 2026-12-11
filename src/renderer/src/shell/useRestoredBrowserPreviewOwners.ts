import { useEffect } from 'react'
import { restoreBrowserPreviewOwnerLeases } from './browser-preview-owner-leases'

/** Once per page load: takes up again the Browser preview owners the page held before a reload. */
export function useRestoredBrowserPreviewOwners() {
  useEffect(restoreBrowserPreviewOwnerLeases, [])
}
