import type { ReactNode } from 'react'

/**
 * A place in the band for a control whose label truncates. A popover's wrapper is as wide as its
 * trigger's whole text, so on its own it never shrinks and the band overflows its card. This slot
 * has no minimum width, so the label truncates and the band stays inside the card.
 */
export function ShrinkableSlot({ children }: { readonly children: ReactNode }) {
  return <div className="min-w-0">{children}</div>
}
