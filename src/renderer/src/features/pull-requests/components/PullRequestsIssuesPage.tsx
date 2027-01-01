import { Suspense, useId } from 'react'
import { SidebarPageHeaderTabs } from '@/shared/ui/SidebarPageHeaderTabs'
import { IssuesPageBody } from '@/features/issues/components'
import { usePageKind } from '../hooks/usePageKind'
import { usePageKindShortcuts } from '../hooks/usePageKindShortcuts'
import { PageKindTabs } from './PageKindTabs'
import { PullRequestsPageBody } from './PullRequestsPageBody'

/**
 * Pull requests & Issues (issue #702): one page, a tab for each. The tabs sit in the frame's bar in
 * place of the page's name, where the active tab's own controls share the bar's end (host filter,
 * Refresh and, on Issues, New issue); below the bar the tab's list and detail take the page. Each
 * tab keeps its own list tabs, filters, saved views and open item, so switching back finds the
 * tab as it was. Only the active tab is mounted: the other's state lives in its stores and in
 * what the page remembers (`usePageKindStore`).
 */
export function PullRequestsIssuesPage() {
  const { kind, selectKind, step } = usePageKind()
  usePageKindShortcuts(step)
  const idPrefix = useId()

  return (
    <>
      <SidebarPageHeaderTabs>
        <PageKindTabs kind={kind} idPrefix={idPrefix} onSelect={selectKind} />
      </SidebarPageHeaderTabs>
      <div
        role="tabpanel"
        id={`${idPrefix}-panel`}
        aria-labelledby={`${idPrefix}-tab-${kind}`}
        className="flex min-h-0 min-w-0 flex-1"
      >
        <Suspense
          fallback={
            <output
              aria-live="polite"
              className="flex size-full items-center justify-center bg-bg text-sm text-text-tertiary"
            >
              Loading…
            </output>
          }
        >
          {kind === 'issues' ? <IssuesPageBody /> : <PullRequestsPageBody />}
        </Suspense>
      </div>
    </>
  )
}
