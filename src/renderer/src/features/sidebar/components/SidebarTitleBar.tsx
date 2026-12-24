import { PanelLeft } from 'lucide-react'
import { cn } from '@/shared/lib/cn'
import { windowButtonsInset } from '@/shared/lib/window-buttons'
import { Button } from '@/shared/ui/Button'
import { useUIStore } from '@/shell/ui-store'

/**
 * The title bar strip (ADR 0093, decisions 17 and 18): the window buttons' space, the lockup at
 * its 28px height, and Hide sidebar at the far end.
 *
 * 44px tall, so the lockup's middle is at y 22, where the 12px window buttons centre with
 * `trafficLightPosition` y 16. The strip stays in fullscreen, and on Windows and Linux, to hold
 * the lockup, and only loses the inset the macOS window buttons need (`windowButtonsInset`). It is
 * a window drag region; the lockup and the button are not.
 * Hide sidebar sits at the far end so the lockup stays beside the window buttons, apart from the
 * header's Show sidebar.
 */
export function SidebarTitleBar({ isFullscreen }: { readonly isFullscreen: boolean }) {
  const toggleSidebar = useUIStore((state) => state.toggleSidebar)

  // The press hides the button it came from, so focus goes to the one that undoes it (the
  // header's or a page bar's Show sidebar) once that is drawn, not to the page body.
  function hideSidebar() {
    toggleSidebar()
    requestAnimationFrame(() => {
      document.querySelector<HTMLElement>('[data-show-sidebar]')?.focus()
    })
  }

  return (
    <div
      data-qa="sidebar-titlebar"
      className={cn(
        'drag-region flex h-11 shrink-0 items-center gap-2 pr-2 transition-[padding] duration-200 ease-out',
        windowButtonsInset(isFullscreen) ? 'pl-20' : 'pl-3.5',
      )}
    >
      {/* globals.css draws the Appearance's lockup (`.brand-lockup`), fetching only that file. */}
      <span
        role="img"
        aria-label="OpenWaggle"
        data-qa="sidebar-brand"
        className="brand-lockup no-drag h-7 min-w-0"
      />
      <Button
        variant="ghost"
        size="icon-sm"
        aria-label="Hide sidebar"
        aria-expanded={true}
        title="Hide sidebar"
        data-qa="sidebar-hide"
        data-hide-sidebar=""
        onClick={hideSidebar}
        className="no-drag ml-auto"
      >
        <PanelLeft className="size-4" />
      </Button>
    </div>
  )
}
