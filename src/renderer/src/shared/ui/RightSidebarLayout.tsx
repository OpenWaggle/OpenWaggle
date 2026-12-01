import { useEffect, useRef, useState } from 'react'
import { useMediaQuery } from '@/shared/hooks/useMediaQuery'
import { RightSidebarFrame } from './RightSidebarFrame'
import { RightSidebarResizeRail } from './RightSidebarResizeRail'
import { RightSidebarSheet } from './RightSidebarSheet'
import { clampWidth, pixelValue, sidebarWidthValue } from './right-sidebar-layout-sizing'
import type { RightSidebarLayoutProps } from './right-sidebar-layout-types'
import { initialStoredWidth, useSidebarWidthStore } from './right-sidebar-width-store'

export { sidebarWidthValue } from './right-sidebar-layout-sizing'

function useStoredSidebarWidth({
  defaultWidth,
  maxWidth,
  minWidth,
  storageKey,
}: Pick<
  RightSidebarLayoutProps['sizing'],
  'defaultWidth' | 'maxWidth' | 'minWidth' | 'storageKey'
>) {
  const sharedWidth = useSidebarWidthStore((state) => state.widths[storageKey])
  const [initialWidth] = useState(() => initialStoredWidth(storageKey, defaultWidth))
  const width = clampWidth(sharedWidth ?? initialWidth, minWidth, maxWidth)
  const widthRef = useRef(width)

  function commitWidth(nextWidth: number) {
    const clampedWidth = clampWidth(nextWidth, minWidth, maxWidth)
    widthRef.current = clampedWidth
    useSidebarWidthStore.getState().setWidth(storageKey, clampedWidth)
  }

  return { commitWidth, width, widthRef }
}

export function RightSidebarLayout({
  children,
  focusScopeKey = null,
  maximized = false,
  open,
  sizing,
  sidebar,
  onOpenChange,
  shouldAcceptWidth,
}: RightSidebarLayoutProps) {
  const { defaultWidth, mainMinWidth, maxWidth, minWidth, sheetBreakpointPx, storageKey } = sizing
  const rootRef = useRef<HTMLDivElement>(null)
  const mainRef = useRef<HTMLDivElement>(null)
  const sidebarRef = useRef<HTMLDivElement>(null)
  const panelRef = useRef<HTMLDivElement>(null)
  const [hasOpened, setHasOpened] = useState(false)
  const focusScopeRef = useRef(focusScopeKey)
  const { commitWidth, width, widthRef } = useStoredSidebarWidth({
    defaultWidth,
    maxWidth,
    minWidth,
    storageKey,
  })
  const isSheet = useMediaQuery(`(max-width: ${String(sheetBreakpointPx)}px)`)
  const shouldRenderSidebar = hasOpened || open

  useEffect(() => {
    widthRef.current = width
    sidebarRef.current?.style.setProperty(
      'width',
      open && !isSheet
        ? maximized
          ? '100%'
          : sidebarWidthValue(width, mainMinWidth)
        : pixelValue(0),
    )
    panelRef.current?.style.setProperty('width', '100%')
  }, [isSheet, mainMinWidth, maximized, open, width, widthRef])

  useEffect(() => {
    const panel = panelRef.current
    const activeElement = document.activeElement
    if (open || !panel || !activeElement || !panel.contains(activeElement)) return
    mainRef.current?.focus({ preventScroll: true })
  }, [open])

  useEffect(() => {
    const scopeChanged = focusScopeRef.current !== focusScopeKey
    focusScopeRef.current = focusScopeKey
    // The panel opened because the Session changed, not because the user opened it.
    if (scopeChanged) return
    const panel = panelRef.current
    if (isSheet || !open || !panel || panel.contains(document.activeElement)) return
    queueMicrotask(() => {
      const target = panel.querySelector<HTMLElement>(
        '[data-right-sidebar-focus-target="true"], button:not(:disabled), [href], [tabindex]:not([tabindex="-1"])',
      )
      ;(target ?? panel).focus({ preventScroll: true })
    })
  }, [focusScopeKey, isSheet, open])

  function captureSidebar(node: HTMLDivElement | null) {
    sidebarRef.current = node
  }

  function captureRoot(node: HTMLDivElement | null) {
    rootRef.current = node
    if (node && open) setHasOpened(true)
  }

  function captureMain(node: HTMLDivElement | null) {
    mainRef.current = node
  }

  function capturePanel(node: HTMLDivElement | null) {
    panelRef.current = node
  }

  function applyWidth(nextWidth: number) {
    widthRef.current = nextWidth
    sidebarRef.current?.style.setProperty(
      'width',
      maximized ? '100%' : sidebarWidthValue(nextWidth, mainMinWidth),
    )
    panelRef.current?.style.setProperty('width', '100%')
  }

  return (
    <RightSidebarFrame
      captures={{ captureMain, capturePanel, captureRoot }}
      content={{ children, sidebar }}
      rail={
        !maximized && (
          <RightSidebarResizeRail
            actions={{ applyWidth, commitWidth }}
            bounds={{ maxWidth, mainMinWidth, minWidth }}
            handles={{ panel: panelRef, root: rootRef, sidebar: sidebarRef, width: widthRef }}
            state={{ open, width }}
            {...(shouldAcceptWidth === undefined ? {} : { shouldAcceptWidth })}
          />
        )
      }
      shell={{ isSheet, maximized, mainMinWidth, open, shouldRenderSidebar, width, captureSidebar }}
      sheet={
        isSheet && shouldRenderSidebar ? (
          <RightSidebarSheet open={open} onOpenChange={onOpenChange} focusFallback={mainRef}>
            {sidebar}
          </RightSidebarSheet>
        ) : null
      }
    />
  )
}
