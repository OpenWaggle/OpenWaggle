import type { SidebarView } from '../model/sidebar-types'

/**
 * Settings is the one view that hides the sidebar. A Sidebar page (`/pages/<id>`) opens beside it
 * and fills the main area, so while one shows no Session is the open one; `/usage`, `/skills` and
 * `/agents` only redirect to their pages (ADR 0093). A Parallel Waggle Overview
 * (`/parallel-waggle/<id>`) opens the same way.
 */
export function activeViewFromPathname(pathname: string) {
  if (pathname === '/settings' || pathname.startsWith('/settings/')) {
    return 'settings' satisfies SidebarView
  }
  if (pathname.startsWith('/pages/') || pathname.startsWith('/parallel-waggle/')) {
    return 'page' satisfies SidebarView
  }
  return 'chat' satisfies SidebarView
}
