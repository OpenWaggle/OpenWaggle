import { lazy } from 'react'

const LoadedIssuesPage = lazy(() =>
  import('./IssuesPage').then((module) => ({ default: module.IssuesPage })),
)

/** Lazy boundary for the Issues page so its bundle stays out of the startup graph. */
export function IssuesPageBody() {
  return <LoadedIssuesPage />
}
