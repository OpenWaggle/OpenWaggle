import { createFileRoute, redirect } from '@tanstack/react-router'
import { isSidebarPageId } from '@/shared/lib/sidebar-pages'
import { SidebarPageRouteSurface } from './-sidebar-page-route-surface'
import { parseSidebarPageRouteSearch } from './-sidebar-page-route-search'

/** A Sidebar page (ADR 0093). It opens in the main area beside the sidebar, which stays. */
export const Route = createFileRoute('/pages/$page')({
  // The component stays in the startup graph: it is the frame, made of startup modules (the shell's
  // Show sidebar, its store). Split, its chunk re-signed every module it reaches, and Rolldown cut
  // the startup chunks into more pieces. The page bodies load with lazy() inside the frame.
  codeSplitGroupings: [],
  validateSearch: parseSidebarPageRouteSearch,
  beforeLoad: ({ params }) => {
    if (!isSidebarPageId(params.page)) redirect({ to: '/', replace: true, throw: true })
  },
  component: SidebarPageRouteView,
})

function SidebarPageRouteView() {
  const { page } = Route.useParams()
  // beforeLoad sent any other id home, so this holds while the route renders.
  return isSidebarPageId(page) ? <SidebarPageRouteSurface page={page} /> : null
}
