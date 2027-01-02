import { type ReactNode, useState } from 'react'
import { cn } from '@/shared/lib/cn'
import { useSidebarDockedOpen } from '@/shared/lib/sidebar-responsive'
import { windowButtonsInset } from '@/shared/lib/window-buttons'
import { PanelErrorBoundary } from '@/shared/ui/PanelErrorBoundary'
import {
  SidebarPageHeaderSlotContext,
  SidebarPageHeaderTabsContext,
} from '@/shared/ui/SidebarPageHeaderSlot'
import { ShowSidebarButton } from './ShowSidebarButton'
import { useUIStore } from './ui-store'
import { useFullscreen } from './useFullscreen'

interface SidebarPageFrameProps {
  /** The page's name, as its row in the sidebar says it. */
  readonly title: string
  /**
   * The page draws its own tabs in the bar, in place of its name (`SidebarPageHeaderTabs`): the
   * name stays for a screen reader and the bar keeps a place for the tabs beside its controls.
   */
  readonly tabsInBar?: boolean
  readonly children: ReactNode
}

/**
 * The frame a Sidebar page opens in, beside the sidebar (ADR 0093). Its bar is as tall as the chat
 * header and drags the window, and it names the page instead of a Session. The sidebar is the way
 * out, so there is no Back to app; while the sidebar is hidden the bar shows Show sidebar, clear of
 * the window buttons. A page with tabs of its own (`tabsInBar`) shows them where the name was, as
 * tabs that sit on the body's edge. The body is the `settings` container the moved Settings
 * sections size against (`SettingsSectionContainer`), and each page owns its scroll inside it.
 */
export function SidebarPageFrame({ title, tabsInBar = false, children }: SidebarPageFrameProps) {
  const sidebarOpen = useUIStore((state) => state.sidebarOpen)
  const sidebarDockedOpen = useSidebarDockedOpen(sidebarOpen)
  const toggleSidebar = useUIStore((state) => state.toggleSidebar)
  const isFullscreen = useFullscreen()
  const [headerSlot, setHeaderSlot] = useState<HTMLElement | null>(null)
  const [tabsSlot, setTabsSlot] = useState<HTMLElement | null>(null)

  return (
    <div
      data-sidebar-page-frame=""
      className="absolute inset-0 z-50 flex size-full flex-col overflow-hidden bg-bg"
    >
      <header
        className={cn(
          '@container/page-bar drag-region flex h-12 shrink-0 items-center gap-2 border-b border-border bg-bg-title-bar px-5',
          // A tab sits one pixel over the bar's line, which `overflow-hidden` would cut.
          tabsInBar ? 'overflow-x-clip' : 'overflow-hidden',
          !sidebarDockedOpen && windowButtonsInset(isFullscreen) && 'pl-20',
        )}
      >
        {sidebarDockedOpen ? null : (
          <ShowSidebarButton onToggleSidebar={toggleSidebar} bordered={tabsInBar} />
        )}
        <h1
          className={cn(
            'min-w-0 truncate text-sm font-medium text-text-primary',
            tabsInBar && 'sr-only',
          )}
        >
          {title}
        </h1>
        {tabsInBar ? (
          <div ref={setTabsSlot} className="-mb-px flex min-w-0 shrink self-end" />
        ) : null}
        <div ref={setHeaderSlot} className="no-drag ml-auto flex shrink-0 items-center gap-1.5" />
      </header>
      <div className="@container/settings flex min-h-0 min-w-0 flex-1 overflow-hidden">
        <PanelErrorBoundary
          name={title}
          resetKey={title}
          className="flex min-w-0 flex-1 overflow-hidden"
        >
          <SidebarPageHeaderSlotContext value={headerSlot}>
            <SidebarPageHeaderTabsContext value={tabsSlot}>{children}</SidebarPageHeaderTabsContext>
          </SidebarPageHeaderSlotContext>
        </PanelErrorBoundary>
      </div>
    </div>
  )
}
