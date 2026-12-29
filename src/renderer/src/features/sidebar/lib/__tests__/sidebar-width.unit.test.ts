import { describe, expect, it } from 'vitest'
import {
  clampSidebarWidth,
  resolveMobileSheetWidthCss,
  resolveSidebarMaxWidth,
  resolveSidebarMinWidth,
  SIDEBAR_DEFAULT_WIDTH_PX,
  SIDEBAR_MAIN_CONTENT_MIN_WIDTH_PX,
  SIDEBAR_MIN_WIDTH_PX,
  SIDEBAR_MOBILE_SHEET_MAX_WIDTH_PX,
  SIDEBAR_RESTORE_DRAG_THRESHOLD_PX,
  SIDEBAR_STORED_MAX_WIDTH_PX,
  sanitizeSidebarWidthPx,
  shouldCollapseSidebarOnDrag,
  shouldRestoreSidebarOnDrag,
} from '../sidebar-width'

describe('sidebar-width', () => {
  it.each([
    ['default 100% scale', 100, SIDEBAR_MIN_WIDTH_PX],
    ['smaller 80% scale never drops below traffic-light floor', 80, SIDEBAR_MIN_WIDTH_PX],
    ['enlarged 125% scale widens floor proportionally', 125, 275],
  ])('resolveSidebarMinWidth: %s', (_label, scale, expected) => {
    expect(resolveSidebarMinWidth(scale)).toBe(expected)
  })

  it.each([
    [
      'desktop 1200px viewport reserves main content width',
      1200,
      220,
      1200 - SIDEBAR_MAIN_CONTENT_MIN_WIDTH_PX,
    ],
    [
      'minimum 800px window reserves main content width',
      800,
      220,
      800 - SIDEBAR_MAIN_CONTENT_MIN_WIDTH_PX,
    ],
    ['very narrow viewport never returns less than minWidth', 500, 220, 220],
  ])('resolveSidebarMaxWidth: %s', (_label, viewport, minWidth, expected) => {
    expect(resolveSidebarMaxWidth(viewport, minWidth)).toBe(expected)
  })

  it.each([
    ['in range rounded', 360.4, 220, 780, 360],
    ['below minimum', 120, 220, 780, 220],
    ['above maximum', 920, 220, 780, 780],
    ['inverted bounds fall back to minimum', 300, 260, 200, 260],
  ])('clampSidebarWidth: %s', (_label, width, min, max, expected) => {
    expect(clampSidebarWidth(width, min, max)).toBe(expected)
  })

  it.each([
    ['valid width', 440, 440],
    ['below minimum clamps to floor', 100, SIDEBAR_MIN_WIDTH_PX],
    ['above ceiling clamps to stored max', 9999, SIDEBAR_STORED_MAX_WIDTH_PX],
    ['NaN falls back to default', Number.NaN, SIDEBAR_DEFAULT_WIDTH_PX],
    ['non-number falls back to default', '440', SIDEBAR_DEFAULT_WIDTH_PX],
    ['undefined falls back to default', undefined, SIDEBAR_DEFAULT_WIDTH_PX],
  ])('sanitizeSidebarWidthPx: %s', (_label, value, expected) => {
    expect(sanitizeSidebarWidthPx(value)).toBe(expected)
  })

  it('triggers collapse drag only past 75% past the minimum width toward the left edge', () => {
    expect(shouldCollapseSidebarOnDrag(54, SIDEBAR_MIN_WIDTH_PX)).toBe(true)
    expect(shouldCollapseSidebarOnDrag(55, SIDEBAR_MIN_WIDTH_PX)).toBe(false)
    expect(shouldCollapseSidebarOnDrag(220, SIDEBAR_MIN_WIDTH_PX)).toBe(false)
  })

  it('triggers restore drag once pulled past the restore threshold', () => {
    expect(shouldRestoreSidebarOnDrag(SIDEBAR_RESTORE_DRAG_THRESHOLD_PX - 1)).toBe(false)
    expect(shouldRestoreSidebarOnDrag(SIDEBAR_RESTORE_DRAG_THRESHOLD_PX)).toBe(true)
  })

  it('caps the mobile sheet width expression at the mobile sheet maximum', () => {
    expect(resolveMobileSheetWidthCss(316)).toBe('min(calc(100vw - 0.75rem), 316px)')
    expect(resolveMobileSheetWidthCss(700)).toBe(
      `min(calc(100vw - 0.75rem), ${String(SIDEBAR_MOBILE_SHEET_MAX_WIDTH_PX)}px)`,
    )
    expect(resolveMobileSheetWidthCss(120)).toBe(
      `min(calc(100vw - 0.75rem), ${String(SIDEBAR_MIN_WIDTH_PX)}px)`,
    )
  })
})
