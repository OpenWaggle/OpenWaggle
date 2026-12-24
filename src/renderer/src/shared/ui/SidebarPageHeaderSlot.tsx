import { createContext, type ReactNode, use } from 'react'
import { createPortal } from 'react-dom'

/**
 * Where a Sidebar page puts its own controls in the frame's bar, after the page's name (ADR 0093):
 * the frame owns the bar, and the page's body, which loads later in its own chunk, fills it.
 */
export const SidebarPageHeaderSlotContext = createContext<HTMLElement | null>(null)

/** Draws `children` at the end of the page frame's bar; nothing outside a frame. */
export function SidebarPageHeaderActions({ children }: { readonly children: ReactNode }) {
  const slot = use(SidebarPageHeaderSlotContext)
  return slot === null ? null : createPortal(children, slot)
}
