import { CHAT_MIN_WIDTH } from '@/shell/ui-store'

/** Default desktop sidebar width (matches ADR 0093's `w-79` baseline). */
export const SIDEBAR_DEFAULT_WIDTH_PX = 316

/** Narrowest desktop width that still clears macOS traffic lights, brand lockup and Hide button. */
export const SIDEBAR_MIN_WIDTH_PX = 220

/** Minimum width in rem so enlarged interface scales widen the floor proportionally. */
const SIDEBAR_MIN_WIDTH_REM = 13.75
const BASE_ROOT_FONT_SIZE_PX = 16
const INTERFACE_SCALE_BASE_PERCENT = 100

/** Stored sanity ceiling; live clamping always reserves `SIDEBAR_MAIN_CONTENT_MIN_WIDTH_PX`. */
export const SIDEBAR_STORED_MAX_WIDTH_PX = 1600

/** Cap on the mobile slide-over sheet width so wider desktop preferences still leave room to tap out. */
export const SIDEBAR_MOBILE_SHEET_MAX_WIDTH_PX = 420

/** Minimum width kept for the main chat/page workspace beside the docked left sidebar. */
export const SIDEBAR_MAIN_CONTENT_MIN_WIDTH_PX = CHAT_MIN_WIDTH

/** Dragging past 75% of the minimum width toward the left window edge snaps the sidebar closed. */
export const SIDEBAR_COLLAPSE_DRAG_RATIO = 0.75

/** Dragging right at least 48px from the collapsed left edge reopens the sidebar. */
export const SIDEBAR_RESTORE_DRAG_THRESHOLD_PX = 48

/** Pointer movement beyond this counts as a resize drag and suppresses an accidental click. */
export const SIDEBAR_DRAG_MOVE_THRESHOLD_PX = 2

/** Keyboard step when resizing the left sidebar with arrow keys. */
export const SIDEBAR_KEYBOARD_STEP_PX = 16

/** Body class applied during an active left-sidebar drag for global col-resize cursor & no-select. */
export const SIDEBAR_RESIZE_BODY_CLASS = 'left-sidebar-resizing'

/** Minimum width at the current interface scale, never narrower than `SIDEBAR_MIN_WIDTH_PX`. */
export function resolveSidebarMinWidth(interfaceScalePercent = INTERFACE_SCALE_BASE_PERCENT) {
  const rootFontSizePx =
    (interfaceScalePercent / INTERFACE_SCALE_BASE_PERCENT) * BASE_ROOT_FONT_SIZE_PX
  return Math.max(SIDEBAR_MIN_WIDTH_PX, Math.ceil(SIDEBAR_MIN_WIDTH_REM * rootFontSizePx))
}

/** Widest docked sidebar that still preserves `mainMinWidth` for the main workspace. */
export function resolveSidebarMaxWidth(
  viewportWidth: number,
  minWidth = SIDEBAR_MIN_WIDTH_PX,
  mainMinWidth = SIDEBAR_MAIN_CONTENT_MIN_WIDTH_PX,
) {
  return Math.max(minWidth, Math.floor(viewportWidth) - mainMinWidth)
}

/** Clamp a sidebar width into `[minWidth, maxWidth]`, rounded to whole pixels. */
export function clampSidebarWidth(width: number, minWidth: number, maxWidth: number) {
  const upper = Math.max(minWidth, maxWidth)
  return Math.round(Math.min(upper, Math.max(minWidth, width)))
}

/** Clamp and validate a persisted sidebar width, falling back to the 316px default. */
export function sanitizeSidebarWidthPx(value: unknown) {
  if (typeof value !== 'number' || !Number.isFinite(value)) return SIDEBAR_DEFAULT_WIDTH_PX
  return clampSidebarWidth(value, SIDEBAR_MIN_WIDTH_PX, SIDEBAR_STORED_MAX_WIDTH_PX)
}

/** True when an active left drag has crossed far enough past the floor to collapse the sidebar. */
export function shouldCollapseSidebarOnDrag(rawWidth: number, minWidth: number) {
  return rawWidth < minWidth * (1 - SIDEBAR_COLLAPSE_DRAG_RATIO)
}

/** True when an edge restore drag has pulled far enough right to reopen the sidebar. */
export function shouldRestoreSidebarOnDrag(rawWidth: number) {
  return rawWidth >= SIDEBAR_RESTORE_DRAG_THRESHOLD_PX
}

/** Responsive width expression for the narrow-viewport overlay sheet. */
export function resolveMobileSheetWidthCss(preferredWidthPx: number) {
  const cappedWidth = clampSidebarWidth(
    preferredWidthPx,
    SIDEBAR_MIN_WIDTH_PX,
    SIDEBAR_MOBILE_SHEET_MAX_WIDTH_PX,
  )
  return `min(calc(100vw - 0.75rem), ${String(cappedWidth)}px)`
}

/**
 * Move focus out of a closing sidebar to the Show sidebar control (or `<main>` fallback) so
 * turning the sidebar `inert` never drops focus onto `document.body`.
 */
export function moveFocusAfterSidebarClose(sidebarRoot: HTMLElement | null) {
  const active = document.activeElement
  if (sidebarRoot !== null && active !== null && !sidebarRoot.contains(active)) return
  requestAnimationFrame(() => {
    const target =
      document.querySelector<HTMLElement>('[data-show-sidebar]') ??
      document.querySelector<HTMLElement>('main')
    target?.focus({ preventScroll: true })
  })
}
