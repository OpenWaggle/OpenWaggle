import type { BrowserPreviewAnnotationRect } from '@shared/types/browser-preview-controls'
import {
  MAX_ELEMENTS,
  MAX_MARQUEE_CANDIDATES,
  MAX_MARQUEE_SAMPLES,
} from './element-picker-constants'
import { canListElementsAtPoint } from './element-picker-element-context'
import { pointInRect } from './element-picker-geometry'
import { addSelected } from './element-picker-selection'
import type { PickerSession } from './element-picker-types'

/** The sample grid has between this many and MAX_GRID_CELLS columns and rows. */
const MIN_GRID_CELLS = 2
const MAX_GRID_CELLS = 14
/** One sample per this many pixels of marquee width or height. */
const GRID_CELL_SIZE = 42
/** Samples sit in the middle of their grid cell. */
const CELL_CENTER = 0.5
/** Each sampled element and this many ancestors in total are candidates. */
const CANDIDATE_ANCESTOR_DEPTH = 4
/** Smaller elements are never selected by a marquee. */
const MIN_CANDIDATE_SIZE = 2
const HALF = 2

function gridCells(length: number) {
  return Math.max(MIN_GRID_CELLS, Math.min(MAX_GRID_CELLS, Math.ceil(length / GRID_CELL_SIZE)))
}

function isPageElement(element: Element) {
  return element !== document.body && element !== document.documentElement
}

/** Adds the page elements at a point, and their nearest ancestors, to `candidates`. */
function collectAtPoint(candidates: Map<Element, DOMRect>, host: Element, x: number, y: number) {
  const stack = canListElementsAtPoint() ? document.elementsFromPoint(x, y) : []
  for (const element of stack) {
    if (!(element instanceof Element) || !isPageElement(element) || element === host) continue
    let current: Element | null = element
    for (
      let depth = 0;
      current instanceof Element && depth < CANDIDATE_ANCESTOR_DEPTH;
      depth += 1
    ) {
      if (isPageElement(current)) candidates.set(current, current.getBoundingClientRect())
      current = current.parentElement
    }
    if (candidates.size >= MAX_MARQUEE_CANDIDATES) break
  }
}

/** A leaf or a button-like element whose centre is inside the marquee. */
function isMarqueeTarget(element: Element, candidate: DOMRect, rect: BrowserPreviewAnnotationRect) {
  const center = {
    x: candidate.left + candidate.width / HALF,
    y: candidate.top + candidate.height / HALF,
  }
  return (
    pointInRect(center, rect) &&
    (element.children.length === 0 ||
      element instanceof HTMLButtonElement ||
      element instanceof HTMLAnchorElement ||
      element.getAttribute('role') === 'button')
  )
}

/** Elements a marquee selects, smallest first, found by sampling a grid of points inside it. */
function marqueeCandidates(host: Element, rect: BrowserPreviewAnnotationRect) {
  const candidates = new Map<Element, DOMRect>()
  const columns = gridCells(rect.width)
  const rows = gridCells(rect.height)
  const sampleCount = Math.min(MAX_MARQUEE_SAMPLES, columns * rows)
  for (let index = 0; index < sampleCount && candidates.size < MAX_MARQUEE_CANDIDATES; index += 1) {
    const column = index % columns
    const row = Math.floor(index / columns)
    const x = rect.x + ((column + CELL_CENTER) / columns) * rect.width
    const y = rect.y + ((row + CELL_CENTER) / rows) * rect.height
    collectAtPoint(candidates, host, x, y)
  }
  return Array.from(candidates, ([element, candidate]) => ({ element, rect: candidate }))
    .filter(
      ({ rect: candidate }) =>
        candidate.width >= MIN_CANDIDATE_SIZE && candidate.height >= MIN_CANDIDATE_SIZE,
    )
    .filter(({ element, rect: candidate }) => isMarqueeTarget(element, candidate, rect))
    .sort(
      (left, right) => left.rect.width * left.rect.height - right.rect.width * right.rect.height,
    )
}

/** Selects the elements inside a marquee; returns how many it added. */
export function selectElementsInRect(session: PickerSession, rect: BrowserPreviewAnnotationRect) {
  let added = 0
  for (const candidate of marqueeCandidates(session.dom.host, rect)) {
    if (session.selected.size >= MAX_ELEMENTS) break
    if (!session.selected.has(candidate.element) && addSelected(session, candidate.element)) {
      added += 1
    }
  }
  return added
}
