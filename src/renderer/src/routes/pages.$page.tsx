import { createFileRoute, redirect } from '@tanstack/react-router'
import { isSidebarPageId } from '@/shared/lib/sidebar-pages'

/** A Sidebar page (ADR 0090). It opens in the main area beside the sidebar, which stays. */
export const Route = createFileRoute('/pages/$page')({
  beforeLoad: ({ params }) => {
    if (!isSidebarPageId(params.page)) redirect({ to: '/', replace: true, throw: true })
  },
  component: SidebarPageRouteView,
})

function SidebarPageRouteView() {
  return null
}
