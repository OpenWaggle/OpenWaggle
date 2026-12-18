import { createFileRoute, redirect, useNavigate } from '@tanstack/react-router'
import { useEffect } from 'react'
import { isSidebarPageId } from '@/shared/lib/sidebar-pages'
import { isSettingsTab } from './-route-search'
import { SettingsRouteSurface } from './-settings-route-surface'

export const Route = createFileRoute('/settings/$tab')({
  beforeLoad: ({ params }) => {
    // Eight tabs left Settings for Sidebar pages (ADR 0090); a saved link lands on the page.
    if (isSidebarPageId(params.tab)) {
      redirect({ to: '/pages/$page', params: { page: params.tab }, replace: true, throw: true })
    }
  },
  component: SettingsTabRouteView,
})

function SettingsTabRouteView() {
  const navigate = useNavigate()
  const { tab } = Route.useParams()
  const validTab = isSettingsTab(tab) ? tab : null

  useEffect(() => {
    if (validTab === null) {
      void navigate({ to: '/settings', replace: true })
    }
  }, [navigate, validTab])

  if (validTab === null) {
    return null
  }

  return <SettingsRouteSurface tab={validTab} />
}
