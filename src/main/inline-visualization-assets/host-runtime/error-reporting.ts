import type { InlineVisualizationFrame, PostToHost } from './frame'

const MAX_MESSAGE_LENGTH = 300
const MAX_URL_LENGTH = 500
/** A page throwing in a loop reports its first distinct errors; later ones are counted, not sent. */
const MAX_DISTINCT_ERRORS = 20
const REPEAT_FLUSH_MS = 1000
const BUILT_IN_ERROR_TYPES = new Set([
  'Error',
  'TypeError',
  'RangeError',
  'SyntaxError',
  'ReferenceError',
  'EvalError',
  'URIError',
  'AggregateError',
  'DOMException',
])
const RESOURCE_TAGS = new Set(['script', 'link', 'img'])
/** Chromium's own, harmless warning for a `ResizeObserver` callback that resizes what it observes. */
const RESIZE_OBSERVER_WARNING =
  /^ResizeObserver loop (?:completed with undelivered notifications|limit exceeded)/u
const URL_SCHEME = /^[a-z][a-z0-9+.-]*:/iu

type FrameErrorKind = 'script-error' | 'unhandled-rejection' | 'load-failed' | 'request-refused'

interface FrameErrorReport {
  readonly kind: FrameErrorKind
  readonly errorType: string
  readonly message: string
  readonly line?: number
  readonly column?: number
  readonly url?: string
}

function trim(value: string, length: number) {
  return value.length > length ? value.slice(0, length) : value
}

function builtInErrorType(value: unknown) {
  if (typeof value !== 'object' || value === null) return 'unknown'
  const name: unknown = Reflect.get(value, 'name')
  return typeof name === 'string' && BUILT_IN_ERROR_TYPES.has(name) ? name : 'unknown'
}

function positiveInteger(value: unknown) {
  return typeof value === 'number' && Number.isInteger(value) && value > 0 ? value : undefined
}

function textOf(value: unknown, fallback: string) {
  if (typeof value === 'string' && value.length > 0) return trim(value, MAX_MESSAGE_LENGTH)
  if (typeof value === 'object' && value !== null) {
    const message: unknown = Reflect.get(value, 'message')
    if (typeof message === 'string' && message.length > 0) return trim(message, MAX_MESSAGE_LENGTH)
  }
  return fallback
}

function scriptError(event: ErrorEvent) {
  const message: unknown = event.message
  if (typeof message === 'string' && RESIZE_OBSERVER_WARNING.test(message)) return null
  const line = positiveInteger(event.lineno)
  const column = positiveInteger(event.colno)
  return {
    kind: 'script-error',
    errorType: builtInErrorType(event.error),
    message: textOf(message, 'Script error'),
    ...(line === undefined ? {} : { line }),
    ...(column === undefined ? {} : { column }),
  } satisfies FrameErrorReport
}

function resourceError(target: Element) {
  const tag = target.localName
  if (!RESOURCE_TAGS.has(tag)) return null
  const location = target.getAttribute(tag === 'link' ? 'href' : 'src') ?? ''
  const url = trim(location, MAX_URL_LENGTH)
  return {
    kind: 'load-failed',
    errorType: 'unknown',
    message: trim(`Failed to load ${tag}${url ? `: ${url}` : ''}`, MAX_MESSAGE_LENGTH),
    ...(url ? { url } : {}),
  } satisfies FrameErrorReport
}

function policyViolation(event: SecurityPolicyViolationEvent) {
  const blocked = typeof event.blockedURI === 'string' ? event.blockedURI : ''
  const directive = event.effectiveDirective || event.violatedDirective
  const url = URL_SCHEME.test(blocked) ? trim(blocked, MAX_URL_LENGTH) : undefined
  return {
    kind: 'request-refused',
    errorType: 'unknown',
    message: trim(
      `Refused by ${typeof directive === 'string' && directive ? directive : 'the content security policy'}: ${blocked || 'unknown'}`,
      MAX_MESSAGE_LENGTH,
    ),
    ...(url === undefined ? {} : { url }),
  } satisfies FrameErrorReport
}

function errorKey(error: FrameErrorReport) {
  return [error.kind, error.errorType, error.message, error.url, error.line, error.column].join(
    '\u0000',
  )
}

/**
 * Reports what goes wrong inside the fragment without ending it (ADR 0111): uncaught errors,
 * unhandled rejections, scripts, styles and images that fail to load, and requests the content
 * security policy refuses. Each distinct error is posted once with its phase, up to a cap; repeats
 * and errors past the cap are counted and flushed together, so a page throwing in a loop cannot
 * flood the host. Chromium's `ResizeObserver` loop warning is not an error. Every handler is
 * guarded: nothing the fragment patches may make error reporting throw into its page.
 */
export function installErrorReporting(
  frame: InlineVisualizationFrame,
  post: PostToHost,
  hasTrustedInteraction: () => boolean,
) {
  const setTimer = frame.setTimeout.bind(frame)
  const seen = new Set<string>()
  let pendingRepeats = 0
  let flushScheduled = false
  const flushRepeats = () => {
    flushScheduled = false
    const count = pendingRepeats
    pendingRepeats = 0
    if (count > 0) post('openwaggle:inline-visualization:error-repeats', { count })
  }
  const record = (error: FrameErrorReport | null) => {
    if (!error) return
    const key = errorKey(error)
    if (seen.has(key) || seen.size >= MAX_DISTINCT_ERRORS) {
      pendingRepeats += 1
      if (!flushScheduled) {
        flushScheduled = true
        setTimer(flushRepeats, REPEAT_FLUSH_MS)
      }
      return
    }
    seen.add(key)
    post('openwaggle:inline-visualization:frame-error', {
      ...error,
      phase: hasTrustedInteraction() ? 'interaction' : 'load',
    })
  }
  const guarded =
    <TEvent>(read: (event: TEvent) => FrameErrorReport | null) =>
    (event: TEvent) => {
      try {
        record(read(event))
      } catch {
        // Reporting is best effort; a patched built-in must not throw into the fragment.
      }
    }
  // Capture phase, because a resource's `error` event does not bubble.
  frame.addEventListener(
    'error',
    guarded((event: ErrorEvent) => {
      const target: unknown = event.target
      return target instanceof frame.Element ? resourceError(target) : scriptError(event)
    }),
    true,
  )
  frame.addEventListener(
    'unhandledrejection',
    guarded((event: PromiseRejectionEvent) => {
      const reason: unknown = event.reason
      return {
        kind: 'unhandled-rejection',
        errorType: builtInErrorType(reason),
        message: textOf(reason, 'Unhandled promise rejection'),
      } satisfies FrameErrorReport
    }),
  )
  frame.addEventListener('securitypolicyviolation', guarded(policyViolation), true)
}
