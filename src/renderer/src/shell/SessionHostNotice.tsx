import { lazy, Suspense } from 'react'
import { useStaleSessionHost } from '@/shared/hooks/useStaleSessionHost'
import {
  type SessionHostNoticePlacement,
  SessionHostUnreachableSection,
  useSessionHostUnreachable,
} from './SessionHostUnreachableNotice'

// Loaded once the Session Host is stale, which a healthy window never shows.
const LazyStaleSessionHostSection = lazy(() =>
  import('./StaleSessionHostNotice').then((module) => ({
    default: module.StaleSessionHostSection,
  })),
)

/**
 * What the window says about its Session Host: that it cannot reach it, or that it is stale
 * (ADR 0109). Never both: a Host the window cannot reach cannot be checked, so unreachable wins.
 */
export function SessionHostNotice({ placement }: SessionHostNoticePlacement) {
  const unreachable = useSessionHostUnreachable()
  const { stale, restart } = useStaleSessionHost()
  // The live region exists before the notice does, so its text is announced when it appears.
  return (
    <div role="status" className="contents">
      {unreachable ? (
        <SessionHostUnreachableSection placement={placement} />
      ) : stale ? (
        <Suspense fallback={null}>
          <LazyStaleSessionHostSection placement={placement} restart={restart} />
        </Suspense>
      ) : null}
    </div>
  )
}
