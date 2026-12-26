import { createContext } from 'react'

/**
 * Where a Sidebar page puts its own controls in the frame's bar, after the page's name (ADR 0093):
 * the frame owns the bar and provides it here, and the page's body, which loads later in its own
 * chunk, fills it through `SidebarPageHeaderActions`, which stays out of the first load.
 */
export const SidebarPageHeaderSlotContext = createContext<HTMLElement | null>(null)
