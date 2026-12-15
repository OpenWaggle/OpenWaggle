import { Link } from '@tanstack/react-router'
import type { ReactNode } from 'react'
import { lazy, Suspense } from 'react'
import { isPopOutWindow } from '@/shared/lib/window-role'
import { useFirstRunVisible } from '../hooks/useFirstRunVisible'
import { useFirstRunStore } from '../state/first-run-store'
import type { FirstRunDialogProps } from './FirstRunDialog'

// Only a new profile opens the dialog, so its code is not part of every launch.
const LazyFirstRunDialog = lazy(() =>
  import('./FirstRunDialog').then((module) => ({ default: module.FirstRunDialog })),
)

/**
 * The first-run dialog over the Welcome screen of a new profile, loaded only while the first run
 * lasts and never in a Session pop-out.
 */
export function FirstRunOnboarding(props: Omit<FirstRunDialogProps, 'settingsLink'>) {
  const visible = useFirstRunVisible()
  const finish = useFirstRunStore((state) => state.finish)
  if (!visible || isPopOutWindow()) return null

  // Settings is another screen, so leaving for it ends the first run like Skip does; `onLeave`
  // lets the dialog save what it holds first.
  function settingsLink(label: ReactNode, onLeave: () => void) {
    return (
      <Link
        to="/settings/$tab"
        params={{ tab: 'connections' }}
        onClick={() => {
          onLeave()
          finish()
        }}
        className="font-medium text-accent hover:underline"
      >
        {label}
      </Link>
    )
  }

  return (
    <Suspense fallback={null}>
      <LazyFirstRunDialog {...props} settingsLink={settingsLink} />
    </Suspense>
  )
}
