import type { Frame } from 'playwright-core'
import { within } from './visualization-check-async'
import {
  probeVisualizationBoxes,
  probeVisualizationClippedText,
  probeVisualizationContainerEdgeProximity,
  probeVisualizationFrameTextOverflow,
  probeVisualizationReplacedElements,
  probeVisualizationText,
  readVisualizationHeight,
  type VisualizationEdgeProximity,
  type VisualizationHorizontalTextOverflow,
} from './visualization-check-page-functions'

/** Visible text or controls closer than this to a bordered/filled container edge trigger a warning. */
const EDGE_PROXIMITY_THRESHOLD_PX = 4

export interface VisualizationPaintProbe {
  readonly painted: boolean
  readonly scrollHeight: number
  readonly edgeProximity?: VisualizationEdgeProximity | null
  readonly horizontalTextOverflow?: VisualizationHorizontalTextOverflow | null
}

async function probeEdgeProximity(frame: Frame, callMs: number, signal?: AbortSignal) {
  if (signal?.aborted) return null
  return within(
    callMs,
    frame.evaluate(probeVisualizationContainerEdgeProximity, EDGE_PROXIMITY_THRESHOLD_PX),
    signal,
  )
}

async function probeHorizontalTextOverflow(frame: Frame, callMs: number, signal?: AbortSignal) {
  const frameOverflow = await within(
    callMs,
    frame.evaluate(probeVisualizationFrameTextOverflow),
    signal,
  )
  if (frameOverflow !== null || signal?.aborted) return frameOverflow
  return within(callMs, frame.evaluate(probeVisualizationClippedText), signal)
}

/** Measures height, visible paint, edge clearance and horizontal text overflow in one frame. */
export async function probeVisualizationPaint(
  frame: Frame | null,
  callMs: number,
  signal?: AbortSignal,
) {
  if (frame === null || signal?.aborted) return null
  const scrollHeight = await within(callMs, frame.evaluate(readVisualizationHeight), signal)
  if (scrollHeight === null) return null
  let painted = false
  const probes = [
    probeVisualizationReplacedElements,
    probeVisualizationText,
    probeVisualizationBoxes,
  ]
  for (const probe of probes) {
    if (signal?.aborted) return null
    if ((await within(callMs, frame.evaluate(probe), signal)) === true) {
      painted = true
      break
    }
  }
  if (!painted) return { painted: false, scrollHeight } satisfies VisualizationPaintProbe
  const [edgeProximity, horizontalTextOverflow] = await Promise.all([
    probeEdgeProximity(frame, callMs, signal),
    probeHorizontalTextOverflow(frame, callMs, signal),
  ])
  return {
    painted: true,
    scrollHeight,
    edgeProximity,
    horizontalTextOverflow,
  } satisfies VisualizationPaintProbe
}
