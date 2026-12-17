import { lazy, Suspense } from 'react'
import { isPopOutWindow } from '@/shared/lib/window-role'
import { useFirstRunVisible } from '../hooks/useFirstRunVisible'
import { useFirstRunStore } from '../state/first-run-store'
import type { FirstRunDialogProps } from './FirstRunDialog'
import { loadFirstRunChunk } from './load-first-run-chunk'

// Only a new profile opens the dialog, so its code is not part of every launch.
const LazyFirstRunDialog = lazy(() =>
  loadFirstRunChunk().then((module) => ({ default: module.FirstRunDialog })),
)

/**
 * The first-run dialog over the Welcome screen of a new profile, loaded only while the first run
 * lasts and never in a Session pop-out. Kept small: it is in every launch.
 */
export function FirstRunOnboarding(props: Omit<FirstRunDialogProps, 'store'>) {
  const visible = useFirstRunVisible()
  if (!visible || isPopOutWindow()) return null
  return (
    <Suspense fallback={null}>
      <LazyFirstRunDialog {...props} store={useFirstRunStore} />
    </Suspense>
  )
}
