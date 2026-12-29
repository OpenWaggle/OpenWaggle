import type {
  InlineVisualizationFrameEndReason,
  InlineVisualizationFrameError,
  InlineVisualizationReadResult,
} from '@shared/types/inline-visualization'
import type { VisualizationCheckFinding } from '@shared/types/inline-visualization-check'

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
    'The frame did not answer the host within about ten seconds (no ready message, or an unanswered heartbeat), so the host ends it. Something blocks the main thread for that long: an endless loop, a huge synchronous computation or a script that never lets the page finish parsing. Do the work in chunks, in a worker, or on demand.',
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
