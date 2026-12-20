import type { SidebarView } from '../model/sidebar-types'

/**
 * Settings is the one view that hides the sidebar. A Sidebar page (`/pages/<id>`) opens beside it
 * and fills the main area, so while one shows no Session is the open one; `/usage`, `/skills` and
 * `/agents` only redirect to their pages (ADR 0093).
 */
export function activeViewFromPathname(pathname: string) {
  if (pathname === '/settings' || pathname.startsWith('/settings/')) {
    return 'settings' satisfies SidebarView
  }
  if (pathname.startsWith('/pages/')) return 'page' satisfies SidebarView
  return 'chat' satisfies SidebarView
}
