import { PanelLeft } from 'lucide-react'
import { useUpdateIndicator } from '@/features/sidebar/hooks'
import { Button } from '@/shared/ui/Button'

/**
 * The header's Show sidebar button, shown while the sidebar is hidden.
 *
 * The update button lives in the sidebar footer, so a hidden sidebar would hide an update that is
 * ready, waiting or failed. A dot here says the sidebar has one; the name says which.
 *
 * Showing the sidebar removes this button, so focus goes to the sidebar's Hide sidebar, the button
 * that undoes the press; `data-show-sidebar` is how Hide sidebar finds this one for the same reason,
 * and `data-hide-sidebar` how this one finds it. The sidebar is still opening from no width when
 * focus arrives, so the focus must not scroll its clipping wrapper.
 */
export function ShowSidebarButton({
  onToggleSidebar,
  bordered = false,
}: {
  readonly onToggleSidebar: () => void
  /** Drawn as the page's other bar buttons are, with their border (a page whose tabs are in the bar). */
  readonly bordered?: boolean
}) {
  const update = useUpdateIndicator()
  const label = update ? `Show sidebar · ${update.label}` : 'Show sidebar'

  function showSidebar() {
    onToggleSidebar()
    requestAnimationFrame(() => {
      document.querySelector<HTMLElement>('[data-hide-sidebar]')?.focus({ preventScroll: true })
    })
  }

  return (
    <Button
      variant={bordered ? 'secondary' : 'ghost'}
      size={bordered ? 'none' : 'icon-sm'}
      aria-label={label}
      aria-expanded={false}
      data-show-sidebar=""
      onClick={showSidebar}
      className={bordered ? 'no-drag relative size-7 shrink-0 p-0' : 'no-drag relative shrink-0'}
      title={label}
    >
      <PanelLeft className={bordered ? 'size-3.5' : 'size-4'} />
      {update ? (
        <span
          aria-hidden="true"
          data-qa="show-sidebar-update-dot"
          className={
            update.kind === 'failed'
              ? 'absolute top-0.5 right-0.5 size-1.5 rounded-full bg-error ring-2 ring-bg'
              : 'absolute top-0.5 right-0.5 size-1.5 rounded-full bg-accent ring-2 ring-bg'
          }
        />
      ) : null}
    </Button>
  )
}
