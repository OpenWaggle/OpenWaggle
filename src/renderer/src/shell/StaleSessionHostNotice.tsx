import { lazy, Suspense } from 'react'
import { useStaleSessionHost } from '@/shared/hooks/useStaleSessionHost'
import { FloatingNoticeRegion } from './FloatingNotices'

// Loaded once the Session Host is stale, which a healthy window never shows.
const LazyStaleSessionHostCard = lazy(() =>
  import('./lazy-notice-cards').then((module) => ({ default: module.StaleSessionHostCard })),
)

/**
 * Says the Session Host is stale (ADR 0110): the macOS login it started in has ended. The card
 * floats (`FloatingNotices`), so it never moves the app's layout. It mounts anew for each stale
 * Host, so one the person closed comes back only for the next.
 */
export function StaleSessionHostNotice() {
  const { stale, restart } = useStaleSessionHost()
  return (
    <FloatingNoticeRegion>
      {stale ? (
        <Suspense fallback={null}>
          <LazyStaleSessionHostCard restart={restart} />
        </Suspense>
      ) : null}
    </FloatingNoticeRegion>
  )
}
