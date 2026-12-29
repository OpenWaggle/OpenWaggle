import { type CSSProperties, type ReactNode, type RefObject, useEffect, useRef } from 'react'
import { usePreferencesStore } from '@/features/settings/state'
import { isEscapeOutsideTextEntry, useEscapeHotkey } from '@/shared/hooks/useEscapeHotkey'
import { cn } from '@/shared/lib/cn'
import { useRightSidebarCoordinator } from '@/shared/lib/right-sidebar-coordinator'
import {
  SIDEBAR_MOBILE_MEDIA_QUERY,
  useIsSidebarMobile,
  useViewportWidth,
} from '@/shared/lib/sidebar-responsive'
import { Button } from '@/shared/ui/Button'
import { useUIStore } from '@/shell/ui-store'
import {
  clampSidebarWidth,
  moveFocusAfterSidebarClose,
  resolveMobileSheetWidthCss,
  resolveSidebarDefaultWidth,
  resolveSidebarMaxWidth,
  resolveSidebarMinWidth,
  resolveSidebarReservedMainWidth,
  yieldsSidebarEscapeToOverlay,
} from '../lib/sidebar-width'
import { useSidebarViewStore } from '../state/sidebar-view-store'
import { SidebarResizeRail, SidebarRestoreHandle } from './SidebarResizeHandles'

const SHEET_FOCUSABLE_SELECTOR =
  'button:not(:disabled), [href], input:not(:disabled), select:not(:disabled), textarea:not(:disabled), [tabindex]:not([tabindex="-1"])'

interface SidebarFrameProps {
  readonly sidebarOpen: boolean
  readonly settingsView: boolean
  readonly children: ReactNode
  readonly trailing?: ReactNode
}

interface SidebarFramePresentation {
  readonly outerInert?: true
  readonly outerClassName: string
  readonly outerStyle?: CSSProperties
  readonly innerInert?: true
  readonly innerClassName: string
  readonly innerStyle?: CSSProperties
  readonly innerRole?: 'dialog'
  readonly innerModal?: true
  readonly innerLabel?: string
  readonly navTabIndex?: number
  readonly navStyle?: CSSProperties
  readonly navClassName: string
}

function buildSidebarFramePresentation(input: {
  readonly isMobile: boolean
  readonly isVisible: boolean
  readonly clampedWidth: number
  readonly preferredWidth: number
}) {
  const presentation: SidebarFramePresentation = input.isMobile
    ? {
        ...(input.isVisible ? {} : { outerInert: true }),
        outerClassName: cn(
          'fixed inset-0 z-50 transition-opacity duration-200 ease-out',
          input.isVisible ? 'pointer-events-auto opacity-100' : 'pointer-events-none opacity-0',
        ),
        innerClassName: cn(
          'relative h-full max-w-full transition-transform duration-200 ease-out',
          input.isVisible ? 'translate-x-0' : '-translate-x-full',
        ),
        innerStyle: { width: resolveMobileSheetWidthCss(input.preferredWidth) },
        innerRole: 'dialog',
        ...(input.isVisible ? { innerModal: true } : {}),
        innerLabel: 'Sidebar sheet',
        navTabIndex: -1,
        navClassName:
          'flex h-full w-full shrink-0 flex-col justify-between border-r border-border bg-bg-secondary text-sm leading-normal tracking-normal shadow-2xl shadow-bg/30',
      }
    : {
        outerClassName: 'relative shrink-0 transition-[width] duration-200 ease-out',
        outerStyle: {
          width: input.isVisible ? `${String(input.clampedWidth)}px` : '0px',
        },
        ...(input.isVisible ? {} : { innerInert: true }),
        innerClassName: cn('h-full overflow-hidden', !input.isVisible && 'pointer-events-none'),
        navStyle: { width: `${String(input.clampedWidth)}px` },
        navClassName:
          'flex h-full shrink-0 flex-col justify-between border-r border-border bg-bg-secondary text-sm leading-normal tracking-normal',
      }
  return presentation
}

/** Leaving the narrow breakpoint clears mobile sheet state so narrowing again starts collapsed. */
function useResetMobileSheetOnDesktop() {
  useEffect(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return
    const mediaQueryList = window.matchMedia(SIDEBAR_MOBILE_MEDIA_QUERY)
    const onChange = (event: MediaQueryListEvent) => {
      if (!event.matches) useUIStore.getState().setSidebarMobileOpen(false)
    }
    mediaQueryList.addEventListener('change', onChange)
    return () => mediaQueryList.removeEventListener('change', onChange)
  }, [])
}

/** Moves focus into the mobile sheet on open and traps Tab cycling while it is open. */
function useMobileSheetFocusTrap(navRef: RefObject<HTMLElement | null>, active: boolean) {
  useEffect(() => {
    const nav = navRef.current
    if (!active || nav === null) return

    queueMicrotask(() => {
      if (!nav.contains(document.activeElement)) {
        const target = nav.querySelector<HTMLElement>(SHEET_FOCUSABLE_SELECTOR)
        ;(target ?? nav).focus({ preventScroll: true })
      }
    })

    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Tab' || yieldsSidebarEscapeToOverlay(nav, event)) return
      const focusable = Array.from(
        nav.querySelectorAll<HTMLElement>(SHEET_FOCUSABLE_SELECTOR),
      ).filter((element) => element.getClientRects().length > 0 && element.tabIndex >= 0)
      if (focusable.length === 0) {
        event.preventDefault()
        nav.focus({ preventScroll: true })
        return
      }
      const first = focusable[0]
      const last = focusable.at(-1)
      const current = document.activeElement
      if (event.shiftKey && (current === first || !nav.contains(current))) {
        event.preventDefault()
        last?.focus({ preventScroll: true })
        return
      }
      if (!event.shiftKey && (current === last || !nav.contains(current))) {
        event.preventDefault()
        first?.focus({ preventScroll: true })
      }
    }

    document.addEventListener('keydown', onKeyDown)
    return () => document.removeEventListener('keydown', onKeyDown)
  }, [active, navRef])
}

/**
 * Responsive shell frame for the left sidebar:
 * - Desktop (`>= 768px`): docked resizable column that clamps dynamically against the window width
 *   (and any open docked Right panel), supports dragging wider/narrower/closed on its right edge,
 *   double-click / Home reset, keyboard arrow resizing, and a left-edge restore handle when closed.
 * - Narrow/mobile (`< 768px`): modal slide-over sheet with backdrop, focus trap, and Escape
 *   dismissal that defers to nested popovers and dialogs, while keeping `<nav>` and the sibling
 *   main workspace mounted across breakpoint transitions.
 */
export function SidebarFrame({ sidebarOpen, settingsView, children, trailing }: SidebarFrameProps) {
  const isMobile = useIsSidebarMobile()
  const viewportWidth = useViewportWidth()
  const rightPanelOpen = useRightSidebarCoordinator((state) => state.activeClaim !== null)
  const interfaceScale = usePreferencesStore(
    (state) => state.settings.appearancePreferences.typography.interfaceScale,
  )
  const storedWidthPx = useSidebarViewStore((state) => state.sidebarWidthPx)
  const setSidebarWidthPx = useSidebarViewStore((state) => state.setSidebarWidthPx)
  const resetSidebarWidthPx = useSidebarViewStore((state) => state.resetSidebarWidthPx)
  const sidebarMobileOpen = useUIStore((state) => state.sidebarMobileOpen)
  const setSidebarOpen = useUIStore((state) => state.setSidebarOpen)
  const setSidebarMobileOpen = useUIStore((state) => state.setSidebarMobileOpen)

  const outerRef = useRef<HTMLDivElement>(null)
  const navRef = useRef<HTMLElement>(null)

  const preferredWidth = storedWidthPx ?? resolveSidebarDefaultWidth(interfaceScale)
  const minWidth = resolveSidebarMinWidth(interfaceScale)
  const reservedMainWidth = resolveSidebarReservedMainWidth(viewportWidth, rightPanelOpen)
  const maxWidth = resolveSidebarMaxWidth(viewportWidth, minWidth, reservedMainWidth)
  const clampedWidth = clampSidebarWidth(preferredWidth, minWidth, maxWidth)
  const isVisible = !settingsView && (isMobile ? sidebarMobileOpen : sidebarOpen)
  const frame = buildSidebarFramePresentation({
    isMobile,
    isVisible,
    clampedWidth,
    preferredWidth,
  })

  function closeMobileSheet() {
    setSidebarMobileOpen(false)
    moveFocusAfterSidebarClose(outerRef.current)
  }

  useEscapeHotkey(closeMobileSheet, {
    enabled: isMobile && isVisible,
    shouldHandle: (event) =>
      isEscapeOutsideTextEntry(event) && !yieldsSidebarEscapeToOverlay(navRef.current, event),
  })
  useMobileSheetFocusTrap(navRef, isMobile && isVisible)
  useResetMobileSheetOnDesktop()

  return (
    <>
      <div
        ref={outerRef}
        data-qa="sidebar-shell"
        data-sidebar-mode={isMobile ? 'sheet' : 'docked'}
        data-sidebar-state={isVisible ? 'expanded' : 'collapsed'}
        inert={frame.outerInert}
        className={frame.outerClassName}
        style={frame.outerStyle}
      >
        {isMobile ? (
          <Button
            variant="unstyled"
            aria-label="Close sidebar"
            data-qa="sidebar-sheet-backdrop"
            className="absolute inset-0 bg-bg/35 backdrop-blur-xs"
            onClick={closeMobileSheet}
          />
        ) : null}
        {/* inert alone: aria-hidden too warned when the sidebar hid around a focused button (#356). */}
        <div
          role={frame.innerRole}
          aria-modal={frame.innerModal}
          aria-label={frame.innerLabel}
          inert={frame.innerInert}
          className={frame.innerClassName}
          style={frame.innerStyle}
        >
          <nav
            ref={navRef}
            aria-label="Sidebar"
            tabIndex={frame.navTabIndex}
            /*
             * Typography is set here, not inherited. #root runs at 16px with 0.006em tracking,
             * which the prototype does not have, so every inherited size and every letter gap
             * inside the sidebar was wrong before this.
             */
            style={frame.navStyle}
            className={frame.navClassName}
          >
            {children}
          </nav>
        </div>
        {!isMobile && isVisible ? (
          <SidebarResizeRail
            outerRef={outerRef}
            navRef={navRef}
            bounds={{ minWidth, maxWidth }}
            currentWidth={clampedWidth}
            onCommitWidth={setSidebarWidthPx}
            onCollapse={() => {
              setSidebarOpen(false)
              moveFocusAfterSidebarClose(outerRef.current)
            }}
            onResetWidth={resetSidebarWidthPx}
          />
        ) : null}
        {trailing}
      </div>
      {!isMobile && !sidebarOpen && !settingsView ? (
        <SidebarRestoreHandle
          outerRef={outerRef}
          navRef={navRef}
          bounds={{ minWidth, maxWidth }}
          savedWidth={clampedWidth}
          onRestore={(widthPx) => {
            if (widthPx !== undefined) setSidebarWidthPx(widthPx)
            setSidebarOpen(true)
          }}
        />
      ) : null}
    </>
  )
}
