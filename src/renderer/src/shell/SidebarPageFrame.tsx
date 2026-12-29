import { type ReactNode, useState } from 'react'
import { cn } from '@/shared/lib/cn'
import { useSidebarDockedOpen } from '@/shared/lib/sidebar-responsive'
import { windowButtonsInset } from '@/shared/lib/window-buttons'
import { PanelErrorBoundary } from '@/shared/ui/PanelErrorBoundary'
import { SidebarPageHeaderSlotContext } from '@/shared/ui/SidebarPageHeaderSlot'
import { ShowSidebarButton } from './ShowSidebarButton'
import { useUIStore } from './ui-store'
import { useFullscreen } from './useFullscreen'

interface SidebarPageFrameProps {
  /** The page's name, as its row in the sidebar says it. */
  readonly title: string
  readonly children: ReactNode
}

/**
 * The frame a Sidebar page opens in, beside the sidebar (ADR 0093). Its bar is as tall as the chat
 * header and drags the window, and it names the page instead of a Session. The sidebar is the way
 * out, so there is no Back to app; while the sidebar is hidden the bar shows Show sidebar, clear of
 * the window buttons. The body is the `settings` container the moved Settings sections size
 * against (`SettingsSectionContainer`), and each page owns its scroll inside it.
 */
export function SidebarPageFrame({ title, children }: SidebarPageFrameProps) {
  const sidebarOpen = useUIStore((state) => state.sidebarOpen)
  const sidebarDockedOpen = useSidebarDockedOpen(sidebarOpen)
  const toggleSidebar = useUIStore((state) => state.toggleSidebar)
  const isFullscreen = useFullscreen()
  const [headerSlot, setHeaderSlot] = useState<HTMLElement | null>(null)

  return (
    <div
      data-sidebar-page-frame=""
      className="absolute inset-0 z-50 flex size-full flex-col overflow-hidden bg-bg"
    >
      <header
        className={cn(
          'drag-region flex h-12 shrink-0 items-center gap-2 overflow-hidden border-b border-border bg-bg-title-bar px-5',
          !sidebarDockedOpen && windowButtonsInset(isFullscreen) && 'pl-20',
        )}
      >
        {sidebarDockedOpen ? null : <ShowSidebarButton onToggleSidebar={toggleSidebar} />}
        <h1 className="min-w-0 truncate text-sm font-medium text-text-primary">{title}</h1>
        <div ref={setHeaderSlot} className="no-drag ml-auto flex shrink-0 items-center gap-1.5" />
      </header>
      <div className="@container/settings flex min-h-0 min-w-0 flex-1 overflow-hidden">
        <PanelErrorBoundary
          name={title}
          resetKey={title}
          className="flex min-w-0 flex-1 overflow-hidden"
        >
          <SidebarPageHeaderSlotContext value={headerSlot}>{children}</SidebarPageHeaderSlotContext>
        </PanelErrorBoundary>
      </div>
    </div>
  )
}
