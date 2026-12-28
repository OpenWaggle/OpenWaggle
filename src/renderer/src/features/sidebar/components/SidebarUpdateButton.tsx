import { lazy, Suspense } from 'react'
import { useUpdateIndicator } from '../hooks/useUpdateIndicator'

const LazySidebarUpdateChip = lazy(() =>
  import('./SidebarDeferredSurfaces').then((module) => ({
    default: module.SidebarUpdateChip,
  })),
)

/**
 * The sidebar footer's update button: an icon per updater state, with the words in its tooltip
 * and in the popover it opens. The chip UI loads lazily only when an update is active.
 */
export function SidebarUpdateButton() {
  const indicator = useUpdateIndicator()
  if (indicator === null) return null
  return (
    <Suspense fallback={null}>
      <LazySidebarUpdateChip indicator={indicator} />
    </Suspense>
  )
}
