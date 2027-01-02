import { createFileRoute, redirect } from '@tanstack/react-router'
import {
  isLegacySidebarPageId,
  isSidebarPageId,
  LEGACY_SIDEBAR_PAGE_KINDS,
  PULL_REQUESTS_ISSUES_PAGE_ID,
} from '@/shared/lib/sidebar-pages'
import { SidebarPageRouteSurface } from './-sidebar-page-route-surface'
import { parseSidebarPageRouteSearch } from './-sidebar-page-route-search'

/** A Sidebar page (ADR 0093). It opens in the main area beside the sidebar, which stays. */
export const Route = createFileRoute('/pages/$page')({
  // The component stays in the startup graph: it is the frame, made of startup modules (the shell's
  // Show sidebar, its store). Split, its chunk re-signed every module it reaches, and Rolldown cut
  // the startup chunks into more pieces. The page bodies load with lazy() inside the frame.
  codeSplitGroupings: [],
  validateSearch: parseSidebarPageRouteSearch,
  beforeLoad: ({ params, search }) => {
    // The Pull requests page and the Issues page are one page now; their addresses, and the
    // addresses of the items they opened, open it on the tab that was theirs.
    if (isLegacySidebarPageId(params.page)) {
      redirect({
        to: '/pages/$page',
        params: { page: PULL_REQUESTS_ISSUES_PAGE_ID },
        search: { ...search, kind: LEGACY_SIDEBAR_PAGE_KINDS[params.page] },
        replace: true,
        throw: true,
      })
    }
    if (!isSidebarPageId(params.page)) redirect({ to: '/', replace: true, throw: true })
  },
  component: SidebarPageRouteView,
})

function SidebarPageRouteView() {
  const { page } = Route.useParams()
  // beforeLoad sent any other id home, so this holds while the route renders.
  return isSidebarPageId(page) ? <SidebarPageRouteSurface page={page} /> : null
}
