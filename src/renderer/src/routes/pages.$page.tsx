import { createFileRoute, redirect } from '@tanstack/react-router'
import { isSidebarPageId } from '@/shared/lib/sidebar-pages'
import { SidebarPageRouteSurface } from './-sidebar-page-route-surface'

/** A Sidebar page (ADR 0091). It opens in the main area beside the sidebar, which stays. */
export const Route = createFileRoute('/pages/$page')({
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
