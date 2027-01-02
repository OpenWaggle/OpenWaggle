import { type ReactNode, use } from 'react'
import { createPortal } from 'react-dom'
import { SidebarPageHeaderTabsContext } from './SidebarPageHeaderSlot'

/**
 * Draws `children` in the Sidebar page frame's bar where the page's name would be: the page's tabs.
 * Nothing outside a frame that asked for them.
 */
export function SidebarPageHeaderTabs({ children }: { readonly children: ReactNode }) {
  const slot = use(SidebarPageHeaderTabsContext)
  return slot === null ? null : createPortal(children, slot)
}
