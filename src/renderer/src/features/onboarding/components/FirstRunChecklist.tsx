import { Link } from '@tanstack/react-router'
import { lazy, Suspense } from 'react'
import { useFirstRunVisible } from '../hooks/useFirstRunVisible'
import type { FirstRunChecklistProps } from './FirstRunChecklistCard'

// Only a new profile shows the checklist, so its code is not part of every launch.
const LazyFirstRunChecklistCard = lazy(() =>
  import('./FirstRunChecklistCard').then((module) => ({ default: module.FirstRunChecklistCard })),
)

/** The Welcome screen's first-run checklist, loaded only while the first run lasts. */
export function FirstRunChecklist(props: Omit<FirstRunChecklistProps, 'connectionsLink'>) {
  const visible = useFirstRunVisible()
  if (!visible) return null
  return (
    <Suspense fallback={null}>
      <LazyFirstRunChecklistCard
        {...props}
        connectionsLink={
          <Link
            to="/settings/$tab"
            params={{ tab: 'connections' }}
            className="font-medium text-accent hover:underline"
          >
            Settings › Connections
          </Link>
        }
      />
    </Suspense>
  )
}
