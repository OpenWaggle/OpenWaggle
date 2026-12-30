import type {
  InlineVisualizationFrameEndReason,
  InlineVisualizationFrameError,
  InlineVisualizationReadResult,
} from '@shared/types/inline-visualization'
import type { VisualizationCheckFinding } from '@shared/types/inline-visualization-check'
import { visualizationDocumentContentLineOffset } from '../../inline-visualization-frame-document'
import type {
  VisualizationEdgeProximity,
  VisualizationHorizontalTextOverflow,
} from './visualization-check-page-functions'
import type { RenderedVisualization } from './visualization-check-render'

/**
 * What a Visualization check makes of what the frame reported (ADR 0111): an uncaught error or
 * rejection, a script or stylesheet that did not load or was refused, a blank result and a frame
 * the host would end are failures; a failed image, font or fetch, a refused request that is not a
 * script or stylesheet, and console warnings are not.
 */

/** Below this the page takes no room: nothing the person could see. */
export const BLANK_CONTENT_HEIGHT = 8
const SCRIPT_OR_STYLE_REFUSAL = /^Refused by (?:script|style)-src/u
const LOAD_FAILED_TAG = /^Failed to load (script|link|img)\b/u

function where(error: InlineVisualizationFrameError) {
  return error.line === undefined ? '' : ` (line ${String(error.line)})`
}

function withLine(error: InlineVisualizationFrameError) {
  return error.line === undefined ? {} : { line: error.line }
}

function loadFailedFinding(error: InlineVisualizationFrameError) {
  const tag = LOAD_FAILED_TAG.exec(error.message)?.[1]
  const subject = error.url ?? 'a resource'
  if (tag === 'script') {
    return {
      severity: 'failure',
      code: 'script-load-failed',
      message: `A script did not load: ${subject}. Code that depends on it fails. Check the URL and the version in it.`,
    } satisfies VisualizationCheckFinding
  }
  if (tag === 'link') {
    return {
      severity: 'failure',
      code: 'stylesheet-load-failed',
      message: `A stylesheet did not load: ${subject}. Check the URL, or inline the CSS.`,
    } satisfies VisualizationCheckFinding
  }
  return {
    severity: 'warning',
    code: tag === 'img' ? 'image-load-failed' : 'request-failed',
    message:
      tag === 'img'
        ? `An image did not load: ${subject}. Check the URL, or use an https image that allows embedding.`
        : `${error.message}. The page continues without it; check the URL and its CORS headers if the page needs it.`,
  } satisfies VisualizationCheckFinding
}

function refusedFinding(error: InlineVisualizationFrameError) {
  const blocking = SCRIPT_OR_STYLE_REFUSAL.test(error.message)
  return {
    severity: blocking ? 'failure' : 'warning',
    code: blocking ? 'resource-refused' : 'request-refused',
    message: `${error.message}. The frame loads and fetches only over https or wss, never from this computer or its local network, and never over plain http.`,
  } satisfies VisualizationCheckFinding
}

function errorFinding(error: InlineVisualizationFrameError) {
  if (error.kind === 'script-error') {
    return {
      severity: 'failure',
      code: 'uncaught-error',
      ...withLine(error),
      message: `Uncaught ${error.errorType === 'unknown' ? 'error' : error.errorType}${where(error)}: ${error.message}${error.message === 'Script error.' ? ' (the browser hides the message of an error in a script from another origin; add crossorigin="anonymous" to that <script> tag to see it)' : ''}`,
    } satisfies VisualizationCheckFinding
  }
  if (error.kind === 'unhandled-rejection') {
    return {
      severity: 'failure',
      code: 'unhandled-rejection',
      message: `Unhandled promise rejection: ${error.message}. Catch it (await in try/catch, or .catch) or fix what rejects.`,
    } satisfies VisualizationCheckFinding
  }
  return error.kind === 'load-failed' ? loadFailedFinding(error) : refusedFinding(error)
}

const END_MESSAGES = {
  navigated:
    'The page navigated its frame to another document (a location change, a link or a meta refresh). The host ends such a frame. Keep the page in one document and open links through <a href> clicks, which the host asks the person about.',
  'protocol-lost':
    'The frame stopped speaking the host protocol (a message under another capability), so the host ends it. Do not replace the document or post to window.parent yourself.',
  unresponsive:
    'The frame did not answer the host within about ten seconds (no ready message, or an unanswered heartbeat), so the transcript shows a "Not responding" reload bar under it. Something blocks the main thread for that long: an endless loop, a huge synchronous computation or a script that never lets the page finish parsing. Do the work in chunks, in a worker, or on demand.',
} as const satisfies Record<InlineVisualizationFrameEndReason, string>

export function frameEndFinding(reason: InlineVisualizationFrameEndReason) {
  return {
    severity: 'failure',
    code: `frame-ended-${reason}`,
    message: END_MESSAGES[reason],
  } satisfies VisualizationCheckFinding
}

export function blankFinding(contentHeight: number, painted: boolean) {
  if (painted && contentHeight >= BLANK_CONTENT_HEIGHT) return null
  return {
    severity: 'failure',
    code: 'blank-render',
    message:
      contentHeight < BLANK_CONTENT_HEIGHT
        ? `The page is ${String(contentHeight)} px tall, so the person would see nothing. Check that the root element is in the body, has content and is not hidden or zero-sized.`
        : 'The page has height but paints nothing visible (no text, image, graphic or filled box). Check that the script that draws it ran, and that colors are not the same as the background.',
  } satisfies VisualizationCheckFinding
}

export function sourceErrorFinding(reason: string) {
  return {
    severity: 'failure',
    code: 'source-unavailable',
    message: `The frame was told the source could not be read (${reason}).`,
  } satisfies VisualizationCheckFinding
}

type UnreadableSourceReason = Extract<
  InlineVisualizationReadResult,
  { readonly status: 'unavailable' }
>['reason']

const UNREADABLE_MESSAGES = {
  'invalid-path':
    "The file is not inside this Session's folder or working directory, or is a link, or is not a regular file. Write it under the working directory or the Session's visualization folder and use its absolute path.",
  missing: 'The file does not exist. Write it first, then check it by its absolute path.',
  'too-large':
    'The file is over 5 MB, so it cannot be shown. Load large data or images from an https URL.',
  'read-failed': 'The file could not be read. Check its permissions and that it is a regular file.',
  'session-missing': 'This Session no longer exists, so its files cannot be read.',
} as const satisfies Record<UnreadableSourceReason, string>

export function unreadableSourceFinding(reason: UnreadableSourceReason) {
  return {
    severity: 'failure',
    code: reason === 'too-large' ? 'source-too-large' : `source-${reason}`,
    message: UNREADABLE_MESSAGES[reason],
  } satisfies VisualizationCheckFinding
}

/** The findings of the frame's errors, each distinct finding once. */
export function errorFindings(errors: readonly InlineVisualizationFrameError[]) {
  const seen = new Set<string>()
  const findings: VisualizationCheckFinding[] = []
  for (const error of errors) {
    const finding = errorFinding(error)
    const key = `${finding.code}\u0000${finding.message}`
    if (seen.has(key)) continue
    seen.add(key)
    findings.push(finding)
  }
  return findings
}

/** The same error from another width or appearance is one error. */
export function distinctErrors(errors: readonly InlineVisualizationFrameError[]) {
  const seen = new Set<string>()
  return errors.filter((error) => {
    const key = [error.kind, error.message, error.url, error.line, error.column].join('\u0000')
    if (seen.has(key)) return false
    seen.add(key)
    return true
  })
}

/** Deduplicates findings by code and message, keeping the first occurrence. */
export function withoutDuplicateFindings(findings: readonly VisualizationCheckFinding[]) {
  const seen = new Set<string>()
  return findings.filter((finding) => {
    const key = `${finding.code}\u0000${finding.message}`
    if (seen.has(key)) return false
    seen.add(key)
    return true
  })
}

/** An error's line in the file the agent wrote: the document puts its own lines before it. */
function inSourceLines(error: InlineVisualizationFrameError) {
  if (error.line === undefined) return error
  const offset = visualizationDocumentContentLineOffset()
  const { line, ...rest } = error
  return line > offset ? { ...rest, line: line - offset } : rest
}

/** Distinct errors across all renders, mapped back to source line numbers. */
export function renderedErrors(renders: readonly RenderedVisualization[]) {
  return distinctErrors(
    renders.flatMap((rendered) => [
      ...(rendered.snapshot?.errors ?? []).map(inSourceLines),
      ...rendered.requestErrors,
    ]),
  )
}

/**
 * Why the host would end the frame in some render: it said so, or the page that watches it stopped
 * answering (the frame hung so hard that its watcher did too).
 */
export function firstFrameEnd(renders: readonly RenderedVisualization[]) {
  for (const rendered of renders) {
    const reason: InlineVisualizationFrameEndReason | null | undefined =
      rendered.snapshot === null ? 'unresponsive' : rendered.snapshot.endReason
    if (reason !== null) return reason
  }
  return null
}

function formattedWidths(widths: readonly number[]) {
  return [...new Set(widths)]
    .toSorted((left, right) => left - right)
    .map((w) => `${String(w)}px`)
    .join(', ')
}

/**
 * Visible content within a few pixels of the frame's edge is a warning: the host gives fragments
 * 16px default padding, so hitting this means the fragment overrode padding, used negative margins,
 * or placed text/controls flush inside a data-full-bleed layout. Warning rather than failure so
 * legitimate full-bleed visuals do not trigger automatic Host fix loops while still giving the
 * authoring agent a concrete fix in visualize_preview.
 */
export function edgeProximityFinding(
  hits: readonly { readonly width: number; readonly proximity: VisualizationEdgeProximity }[],
) {
  const worst = hits.reduce<(typeof hits)[number] | null>(
    (best, entry) =>
      best === null || entry.proximity.distancePx < best.proximity.distancePx ? entry : best,
    null,
  )
  if (worst === null) return null
  const widths = formattedWidths(hits.map((hit) => hit.width))
  const { distancePx, edge, fullBleed } = worst.proximity
  return {
    severity: 'warning',
    code: 'content-near-edge',
    message: fullBleed
      ? `Text or controls sit ${String(distancePx)}px from the frame's ${edge} edge at ${widths} inside a data-full-bleed fragment. Keep full-bleed graphics at the edge, and give text and interactive controls inner padding so they stay away from the frame border.`
      : `Visible content sits ${String(distancePx)}px from the frame's ${edge} edge at ${widths}. Remove overrides on body padding (the host adds 16px default padding) or add inner padding so text and controls never touch the frame border.`,
  } satisfies VisualizationCheckFinding
}

/**
 * Horizontally overflowing or clipped text is a failure: clipped text is unreadable to the person,
 * is never intentional outside a horizontal scroll box or text-overflow: ellipsis, and has a
 * deterministic layout fix.
 */
export function horizontalTextOverflowFinding(
  hits: readonly {
    readonly width: number
    readonly overflow: VisualizationHorizontalTextOverflow
  }[],
) {
  const worst = hits.reduce<(typeof hits)[number] | null>(
    (best, entry) =>
      best === null || entry.overflow.overflowPx > best.overflow.overflowPx ? entry : best,
    null,
  )
  if (worst === null) return null
  const widths = formattedWidths(hits.map((hit) => hit.width))
  const { kind, overflowPx, sample } = worst.overflow
  return {
    severity: 'failure',
    code: 'horizontal-text-overflow',
    message:
      kind === 'clipped'
        ? `Text ("${sample}") is clipped horizontally by ${String(overflowPx)}px at ${widths}. Allow wrapping, add min-width: 0 on flex or grid children, wrap wide tables in .table-responsive (overflow-x: auto), or shorten labels so all text stays readable.`
        : `Text ("${sample}") overflows the frame horizontally by ${String(overflowPx)}px at ${widths}. Use fluid widths, stack or wrap content at narrow widths, and wrap wide tables in .table-responsive (overflow-x: auto).`,
  } satisfies VisualizationCheckFinding
}

function layoutFindings(renders: readonly RenderedVisualization[]) {
  const findings: VisualizationCheckFinding[] = []
  const edgeHits = renders.flatMap((rendered) =>
    rendered.probe?.edgeProximity
      ? [{ width: rendered.width, proximity: rendered.probe.edgeProximity }]
      : [],
  )
  const edgeFinding = edgeProximityFinding(edgeHits)
  if (edgeFinding !== null) findings.push(edgeFinding)
  const overflowHits = renders.flatMap((rendered) =>
    rendered.probe?.horizontalTextOverflow
      ? [{ width: rendered.width, overflow: rendered.probe.horizontalTextOverflow }]
      : [],
  )
  const overflowFinding = horizontalTextOverflowFinding(overflowHits)
  if (overflowFinding !== null) findings.push(overflowFinding)
  return findings
}

function firstBlankFinding(renders: readonly RenderedVisualization[]) {
  for (const rendered of renders) {
    const finding = blankFinding(
      Math.ceil(rendered.snapshot?.height ?? rendered.probe?.scrollHeight ?? 0),
      rendered.probe?.painted ?? false,
    )
    if (finding !== null) return finding
  }
  return null
}

/** Frame-level findings (end reason, source read error, blank render, layout polish) across renders. */
export function renderedFindings(renders: readonly RenderedVisualization[]) {
  const findings: VisualizationCheckFinding[] = []
  const ended = firstFrameEnd(renders)
  if (ended !== null) findings.push(frameEndFinding(ended))
  const sourceError = renders.find((rendered) => rendered.snapshot?.sourceError)?.snapshot
    ?.sourceError
  if (sourceError) findings.push(sourceErrorFinding(sourceError))
  if (ended === null) {
    const blank = firstBlankFinding(renders)
    if (blank !== null) {
      findings.push(blank)
      return findings
    }
    findings.push(...layoutFindings(renders))
  }
  return findings
}
