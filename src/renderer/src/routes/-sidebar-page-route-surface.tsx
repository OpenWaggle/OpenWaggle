import { lazy, Suspense } from 'react'
import { useFullProviderCatalog } from '@/features/providers/hooks'
import {
  PULL_REQUESTS_ISSUES_PAGE_ID,
  SIDEBAR_PAGE_LABELS,
  type SidebarPageId,
} from '@/shared/lib/sidebar-pages'
import { SidebarPageFrame } from '@/shell'

// Every page body loads with the Settings view's own import: a chunk per page split the modules
// the startup graph shares with them into ten more startup requests, and a chunk of their own
// split the modules they share with Settings into more lazy chunks.
const LazySidebarPageContent = lazy(() =>
  import('@/features/settings/components').then((module) => ({
    default: module.SidebarPageContent,
  })),
)

/** A Sidebar page in its frame, beside the sidebar (ADR 0093). */
export function SidebarPageRouteSurface({ page }: { readonly page: SidebarPageId }) {
  // Waggle and Agents choose models from every provider, as they did in Settings.
  useFullProviderCatalog()
  const title = SIDEBAR_PAGE_LABELS[page]

  return (
    // Pull requests & Issues shows its tabs in the bar, where the other pages show their name.
    <SidebarPageFrame title={title} tabsInBar={page === PULL_REQUESTS_ISSUES_PAGE_ID}>
      <Suspense
        fallback={
          <output
            aria-live="polite"
            className="flex size-full items-center justify-center bg-bg text-sm text-text-tertiary"
          >
            Loading {title}…
          </output>
        }
      >
        <LazySidebarPageContent page={page} />
      </Suspense>
    </SidebarPageFrame>
  )
}
