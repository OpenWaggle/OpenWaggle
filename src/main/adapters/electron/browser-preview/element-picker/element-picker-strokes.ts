import type { BrowserPreviewAnnotationPoint } from '@shared/types/browser-preview-controls'
import {
  MAX_SHORT_VALUE,
  MAX_STROKE_POINTS,
  MAX_STROKES,
  MIN_POINT_DISTANCE,
  SVG_NAMESPACE,
} from './element-picker-constants'
import { updateStatus } from './element-picker-editor-layout'
import { boundedPoint, boundedRect, cleanText } from './element-picker-geometry'
import { nextId } from './element-picker-session'
import type { PickerSession, PickerStroke } from './element-picker-types'

/** Extra space around a stroke's bounds beyond its own width. */
const STROKE_BOUNDS_SLACK = 3
const MIDPOINT_DIVISOR = 2

/** A smooth SVG path through the points: quadratic curves between midpoints. */
export function pathFromPoints(points: readonly BrowserPreviewAnnotationPoint[]) {
  const first = points[0]
  if (!first) return ''
  if (points.length === 1) return `M ${String(first.x)} ${String(first.y)} l .01 .01`
  let path = `M ${String(first.x)} ${String(first.y)}`
  for (let index = 1; index < points.length - 1; index += 1) {
    const current = points[index]
    const next = points[index + 1]
    if (!current || !next) continue
    const midX = (current.x + next.x) / MIDPOINT_DIVISOR
    const midY = (current.y + next.y) / MIDPOINT_DIVISOR
    path += ` Q ${String(current.x)} ${String(current.y)} ${String(midX)} ${String(midY)}`
  }
  const last = points.at(-1) ?? first
  return `${path} L ${String(last.x)} ${String(last.y)}`
}

function strokeBounds(points: readonly BrowserPreviewAnnotationPoint[], widthValue: number) {
  const xs = points.map((point) => point.x)
  const ys = points.map((point) => point.y)
  const paddingValue = widthValue + STROKE_BOUNDS_SLACK
  const left = Math.min(...xs) - paddingValue
  const top = Math.min(...ys) - paddingValue
  const right = Math.max(...xs) + paddingValue
  const bottom = Math.max(...ys) + paddingValue
  return boundedRect({ x: left, y: top, width: right - left, height: bottom - top })
}

/**
 * Extends a stroke, skipping points closer than MIN_POINT_DISTANCE; once the stroke has
 * MAX_STROKE_POINTS, each new point replaces the last.
 */
export function appendStrokePoint(stroke: PickerStroke, rawPoint: BrowserPreviewAnnotationPoint) {
  const point = boundedPoint(rawPoint)
  const previousPoint = stroke.points.at(-1)
  const distance = previousPoint
    ? Math.hypot(point.x - previousPoint.x, point.y - previousPoint.y)
    : Infinity
  if (distance < MIN_POINT_DISTANCE) return
  if (stroke.points.length < MAX_STROKE_POINTS) stroke.points.push(point)
  else stroke.points[stroke.points.length - 1] = point
  stroke.bounds = strokeBounds(stroke.points, stroke.width)
}

/** Starts a drawing at a point with the current colour and width. */
export function beginStroke(session: PickerSession, point: BrowserPreviewAnnotationPoint) {
  if (session.strokes.length >= MAX_STROKES) {
    updateStatus(session, '20 drawing limit')
    return
  }
  const firstPoint = boundedPoint(point)
  const stroke: PickerStroke = {
    id: nextId(session, 'stroke'),
    color: cleanText(session.drawColor, MAX_SHORT_VALUE),
    width: session.drawWidth,
    points: [firstPoint],
    bounds: boundedRect({ x: firstPoint.x, y: firstPoint.y, width: 1, height: 1 }),
  }
  const path = document.createElementNS(SVG_NAMESPACE, 'path')
  path.setAttribute('data-stroke-id', stroke.id)
  path.setAttribute('fill', 'none')
  path.setAttribute('stroke', stroke.color)
  path.setAttribute('stroke-width', String(stroke.width))
  path.setAttribute('stroke-linecap', 'round')
  path.setAttribute('stroke-linejoin', 'round')
  session.dom.svg.append(path)
  session.targetNodes.set(stroke.id, path)
  session.activeStroke = { target: stroke, path }
}

/** Keeps the active drawing when it has more than one point, else drops it. */
export function finishStroke(session: PickerSession, point: BrowserPreviewAnnotationPoint) {
  const { activeStroke } = session
  if (!activeStroke) return
  appendStrokePoint(activeStroke.target, point)
  if (activeStroke.target.points.length > 1) session.strokes.push(activeStroke.target)
  else {
    activeStroke.path.remove()
    session.targetNodes.delete(activeStroke.target.id)
  }
  session.activeStroke = null
}
