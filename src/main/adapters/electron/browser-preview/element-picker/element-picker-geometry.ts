import type {
  BrowserPreviewAnnotationPoint,
  BrowserPreviewAnnotationRect,
} from '@shared/types/browser-preview-controls'
import { CAPTURE_PADDING } from './element-picker-constants'

const PADDING_SIDES = 2

/** Any value's usual text form; page-owned values such as React debug data may be of any type. */
function stringOf(value: unknown) {
  return String(value)
}

/** `String(value || '')`: falsy values become empty text. */
export function textOf(value: unknown) {
  return value ? stringOf(value) : ''
}

/** Collapses whitespace, trims and truncates any value's text form; falsy values become ''. */
export function cleanText(value: unknown, maxLength: number) {
  return textOf(value).replace(/\s+/gu, ' ').trim().slice(0, maxLength)
}

/** Normalises line endings, trims and truncates; falsy values become ''. */
export function cleanMultiline(value: unknown, maxLength: number) {
  return textOf(value).replace(/\r\n?/gu, '\n').trim().slice(0, maxLength)
}

export function finiteNumber(value: number, fallback = 0) {
  return Number.isFinite(value) ? value : fallback
}

export function rectFromDomRect(rect: DOMRectReadOnly) {
  return {
    x: Math.max(0, finiteNumber(rect.left)),
    y: Math.max(0, finiteNumber(rect.top)),
    width: Math.max(1, finiteNumber(rect.width, 1)),
    height: Math.max(1, finiteNumber(rect.height, 1)),
  }
}

export function normalizeRect(
  start: BrowserPreviewAnnotationPoint,
  end: BrowserPreviewAnnotationPoint,
) {
  return {
    x: Math.max(0, Math.min(start.x, end.x)),
    y: Math.max(0, Math.min(start.y, end.y)),
    width: Math.max(1, Math.abs(end.x - start.x)),
    height: Math.max(1, Math.abs(end.y - start.y)),
  }
}

export function pointInRect(
  point: BrowserPreviewAnnotationPoint,
  rect: BrowserPreviewAnnotationRect,
) {
  return (
    point.x >= rect.x &&
    point.x <= rect.x + rect.width &&
    point.y >= rect.y &&
    point.y <= rect.y + rect.height
  )
}

export function boundedPoint(point: BrowserPreviewAnnotationPoint) {
  return {
    x: Math.max(0, Math.min(finiteNumber(point.x), Math.max(1, window.innerWidth))),
    y: Math.max(0, Math.min(finiteNumber(point.y), Math.max(1, window.innerHeight))),
  }
}

/** Clamps a rectangle into the viewport, keeping it at least one pixel wide and high. */
export function boundedRect(rect: BrowserPreviewAnnotationRect) {
  const viewportWidth = Math.max(1, window.innerWidth)
  const viewportHeight = Math.max(1, window.innerHeight)
  const x = Math.max(0, Math.min(finiteNumber(rect.x), viewportWidth - 1))
  const y = Math.max(0, Math.min(finiteNumber(rect.y), viewportHeight - 1))
  const right = Math.max(x + 1, Math.min(finiteNumber(rect.x + rect.width, x + 1), viewportWidth))
  const bottom = Math.max(
    y + 1,
    Math.min(finiteNumber(rect.y + rect.height, y + 1), viewportHeight),
  )
  return { x, y, width: right - x, height: bottom - y }
}

/** The padded, viewport-bounded rectangle around `rects`, or null when there are none. */
export function unionRects(
  rects: readonly BrowserPreviewAnnotationRect[],
  padding = CAPTURE_PADDING,
) {
  if (rects.length === 0) return null
  const left = Math.min(...rects.map((rect) => rect.x))
  const top = Math.min(...rects.map((rect) => rect.y))
  const right = Math.max(...rects.map((rect) => rect.x + rect.width))
  const bottom = Math.max(...rects.map((rect) => rect.y + rect.height))
  return boundedRect({
    x: left - padding,
    y: top - padding,
    width: right - left + padding * PADDING_SIDES,
    height: bottom - top + padding * PADDING_SIDES,
  })
}

/** Shows `node` over `rect`, bounded to the viewport. */
export function positionBox(node: HTMLElement, rect: BrowserPreviewAnnotationRect) {
  const bounded = boundedRect(rect)
  node.style.display = 'block'
  node.style.transform = `translate(${String(bounded.x)}px,${String(bounded.y)}px)`
  node.style.width = `${String(bounded.width)}px`
  node.style.height = `${String(bounded.height)}px`
}

/** The viewport-bounded rectangle an element occupies now. */
export function elementRect(element: Element) {
  return boundedRect(rectFromDomRect(element.getBoundingClientRect()))
}
