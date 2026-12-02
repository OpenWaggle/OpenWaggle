import type { BrowserPreviewAnnotationPoint } from '@shared/types/browser-preview-controls'
import { MIN_REGION_SIZE } from './element-picker-constants'
import { updateStatus } from './element-picker-editor-layout'
import { targetAt } from './element-picker-element-context'
import { boundedRect, normalizeRect, positionBox, rectFromDomRect } from './element-picker-geometry'
import { selectElementsInRect } from './element-picker-marquee'
import { toggleSelected } from './element-picker-selection'
import { isOverlayEvent } from './element-picker-session'
import {
  appendStrokePoint,
  beginStroke,
  finishStroke,
  pathFromPoints,
} from './element-picker-strokes'
import { addRegion, removeTargetAtPoint } from './element-picker-tools'
import type { PickerSession } from './element-picker-types'

const PRIMARY_BUTTON = 0

function eventPoint(event: MouseEvent) {
  return { x: event.clientX, y: event.clientY }
}

/** Keeps a picker gesture from reaching the page. */
function consume(event: Event) {
  event.preventDefault()
  event.stopImmediatePropagation()
}

function hoverAt(session: PickerSession, point: BrowserPreviewAnnotationPoint) {
  const { hoverBox, host } = session.dom
  const target = targetAt(host, point.x, point.y)
  if (target) positionBox(hoverBox, rectFromDomRect(target.getBoundingClientRect()))
  else hoverBox.style.display = 'none'
}

/** Previews the hovered element, the marquee being dragged, or the drawing being drawn. */
export function handlePointerMove(session: PickerSession, event: PointerEvent) {
  const { hoverBox, marqueeBox } = session.dom
  if (isOverlayEvent(session, event)) {
    hoverBox.style.display = 'none'
    return
  }
  const point = eventPoint(event)
  if (session.tool === 'select' && !session.dragStart) {
    hoverAt(session, point)
    return
  }
  hoverBox.style.display = 'none'
  if (session.tool === 'marquee' && session.dragStart) {
    positionBox(marqueeBox, normalizeRect(session.dragStart, point))
    return
  }
  if (session.tool === 'draw' && session.activeStroke) {
    appendStrokePoint(session.activeStroke.target, point)
    session.activeStroke.path.setAttribute('d', pathFromPoints(session.activeStroke.target.points))
  }
}

/** Selects, erases, or starts a marquee or drawing; the page never sees the press. */
export function handlePointerDown(session: PickerSession, event: PointerEvent) {
  if (event.button !== PRIMARY_BUTTON || isOverlayEvent(session, event)) return
  consume(event)
  const point = eventPoint(event)
  if (session.tool === 'select') {
    const target = targetAt(session.dom.host, point.x, point.y)
    if (target) toggleSelected(session, target, event.shiftKey)
    return
  }
  if (session.tool === 'erase') {
    removeTargetAtPoint(session, point)
    return
  }
  session.dragStart = point
  if (session.tool === 'draw') beginStroke(session, point)
}

/** A marquee selects the elements inside it, or marks a region when it holds none. */
function finishMarquee(
  session: PickerSession,
  start: BrowserPreviewAnnotationPoint,
  point: BrowserPreviewAnnotationPoint,
) {
  const rect = boundedRect(normalizeRect(start, point))
  session.dom.marqueeBox.style.display = 'none'
  if (rect.width < MIN_REGION_SIZE || rect.height < MIN_REGION_SIZE) return
  if (selectElementsInRect(session, rect) === 0) addRegion(session, rect)
}

/** Ends a marquee or drawing gesture. */
export function handlePointerUp(session: PickerSession, event: PointerEvent) {
  const start = session.dragStart
  if (!start) return
  consume(event)
  const point = eventPoint(event)
  if (session.tool === 'marquee') finishMarquee(session, start, point)
  if (session.tool === 'draw') finishStroke(session, point)
  session.dragStart = null
  updateStatus(session)
}

/** Swallows page clicks so picking never activates the page's links or buttons. */
export function handleClick(session: PickerSession, event: MouseEvent) {
  if (isOverlayEvent(session, event)) return
  consume(event)
}

export function hideHover(session: PickerSession) {
  session.dom.hoverBox.style.display = 'none'
}
