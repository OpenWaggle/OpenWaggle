import type { ReactNode } from 'react'
import { createPortal } from 'react-dom'

/**
 * Where a dialog opened from a Session row's menu renders: in the document body, outside the row,
 * so the row's hover title never shows over it and the row's own DOM handlers never see it.
 * React still bubbles a portal's events up its component tree, so a right-click inside would
 * reach the row's onContextMenu and open the row menu behind the dialog; it stops here.
 */
export function RowMenuDialogPortal({ children }: { readonly children: ReactNode }) {
  return createPortal(
    <div onContextMenu={(event) => event.stopPropagation()}>{children}</div>,
    document.body,
  )
}
