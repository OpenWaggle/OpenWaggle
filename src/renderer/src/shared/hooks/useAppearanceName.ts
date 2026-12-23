import { useSyncExternalStore } from 'react'
import { currentAppearanceName } from '@/shared/lib/appearance'

const APPEARANCE_DATA_ATTRIBUTE = 'data-theme'

function subscribeToAppearance(onChange: () => void) {
  const observer = new MutationObserver(onChange)
  observer.observe(document.documentElement, {
    attributeFilter: [APPEARANCE_DATA_ATTRIBUTE],
    attributes: true,
  })
  return () => observer.disconnect()
}

export function useAppearanceName() {
  return useSyncExternalStore(subscribeToAppearance, currentAppearanceName, currentAppearanceName)
}
