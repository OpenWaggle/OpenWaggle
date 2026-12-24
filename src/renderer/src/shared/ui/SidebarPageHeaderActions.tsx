import { type ReactNode, use } from 'react'
import { createPortal } from 'react-dom'
import { SidebarPageHeaderSlotContext } from './SidebarPageHeaderSlot'

/** Draws `children` at the end of the Sidebar page frame's bar; nothing outside a frame. */
export function SidebarPageHeaderActions({ children }: { readonly children: ReactNode }) {
  const slot = use(SidebarPageHeaderSlotContext)
  return slot === null ? null : createPortal(children, slot)
}
