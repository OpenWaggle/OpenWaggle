import { useNavigate } from '@tanstack/react-router'
import type { ReactNode } from 'react'
import { lazy, Suspense } from 'react'
import { isPopOutWindow } from '@/shared/lib/window-role'
import { Button } from '@/shared/ui/Button'
import { useFirstRunVisible } from '../hooks/useFirstRunVisible'
import { FIRST_RUN_HOST } from '../lib/first-run-host'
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
export function FirstRunOnboarding(props: Omit<FirstRunDialogProps, 'settingsLink' | 'host'>) {
  const visible = useFirstRunVisible()
  const finish = useFirstRunStore((state) => state.finish)
  const navigate = useNavigate()
  if (!visible || isPopOutWindow()) return null

  // Settings is another screen, so leaving for it ends the first run like Skip does; `onLeave`
  // lets the dialog save what it holds first. A link-styled button with `navigate`, not `Link`:
  // `Link` here would split the router's link module out of the first load into a chunk of its
  // own, one more request at every launch (.agents/memory/performance.md).
  function settingsLink(label: ReactNode, onLeave: () => void) {
    return (
      <Button
        variant="link"
        size="none"
        onClick={() => {
          onLeave()
          finish()
          void navigate({ to: '/settings/$tab', params: { tab: 'connections' } })
        }}
      >
        {label}
      </Button>
    )
  }

  return (
    <Suspense fallback={null}>
      <LazyFirstRunDialog {...props} settingsLink={settingsLink} host={FIRST_RUN_HOST} />
    </Suspense>
  )
}
