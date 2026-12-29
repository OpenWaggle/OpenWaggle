import type { InlineVisualizationFrame, PostToHost } from './frame'
import { instanceOfMethod, regExpMethods, setMethods, stringMethods } from './intrinsics'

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

/**
 * What error reporting uses of the frame's realm, captured when it is installed, before fragment
 * code runs: a fragment that patches `Element`, a `Set` or `RegExp` method or `String.prototype.slice`
 * (or `Reflect.get` and `Reflect.apply`, called through them) changes nothing the reports say.
 */
function captureIntrinsics(frame: InlineVisualizationFrame) {
  const { has, add } = setMethods()
  const { slice } = stringMethods()
  const { test } = regExpMethods()
  const apply = Reflect.apply
  const get = Reflect.get
  const hasInstance = instanceOfMethod()
  const elementClass = frame.Element
  return {
    get,
    isElement: (value: unknown): value is Element => apply(hasInstance, elementClass, [value]),
    setHas: (set: Set<string>, value: string) => apply(has, set, [value]),
    setAdd: (set: Set<string>, value: string) => {
      apply(add, set, [value])
    },
    matches: (pattern: RegExp, text: string) => apply(test, pattern, [text]),
    slice: (value: string, length: number) => apply(slice, value, [0, length]),
  }
}

type Intrinsics = ReturnType<typeof captureIntrinsics>

function trim(intrinsics: Intrinsics, value: string, length: number) {
  return value.length > length ? intrinsics.slice(value, length) : value
}

function builtInErrorType(intrinsics: Intrinsics, value: unknown) {
  if (typeof value !== 'object' || value === null) return 'unknown'
  const name: unknown = intrinsics.get(value, 'name')
  return typeof name === 'string' && intrinsics.setHas(BUILT_IN_ERROR_TYPES, name)
    ? name
    : 'unknown'
}

function positiveInteger(value: unknown) {
  return typeof value === 'number' && Number.isInteger(value) && value > 0 ? value : undefined
}

function textOf(intrinsics: Intrinsics, value: unknown, fallback: string) {
  if (typeof value === 'string' && value.length > 0) {
    return trim(intrinsics, value, MAX_MESSAGE_LENGTH)
  }
  if (typeof value === 'object' && value !== null) {
    const message: unknown = intrinsics.get(value, 'message')
    if (typeof message === 'string' && message.length > 0) {
      return trim(intrinsics, message, MAX_MESSAGE_LENGTH)
    }
  }
  return fallback
}

function scriptError(intrinsics: Intrinsics, event: ErrorEvent) {
  const message: unknown = event.message
  if (typeof message === 'string' && intrinsics.matches(RESIZE_OBSERVER_WARNING, message)) {
    return null
  }
  const line = positiveInteger(event.lineno)
  const column = positiveInteger(event.colno)
  return {
    kind: 'script-error',
    errorType: builtInErrorType(intrinsics, event.error),
    message: textOf(intrinsics, message, 'Script error'),
    ...(line === undefined ? {} : { line }),
    ...(column === undefined ? {} : { column }),
  } satisfies FrameErrorReport
}

function resourceError(intrinsics: Intrinsics, target: Element) {
  const tag = target.localName
  if (!intrinsics.setHas(RESOURCE_TAGS, tag)) return null
  const location = target.getAttribute(tag === 'link' ? 'href' : 'src') ?? ''
  const url = trim(intrinsics, location, MAX_URL_LENGTH)
  return {
    kind: 'load-failed',
    errorType: 'unknown',
    message: trim(intrinsics, `Failed to load ${tag}${url ? `: ${url}` : ''}`, MAX_MESSAGE_LENGTH),
    ...(url ? { url } : {}),
  } satisfies FrameErrorReport
}

function policyViolation(intrinsics: Intrinsics, event: SecurityPolicyViolationEvent) {
  const blocked = typeof event.blockedURI === 'string' ? event.blockedURI : ''
  const directive = event.effectiveDirective || event.violatedDirective
  const url = intrinsics.matches(URL_SCHEME, blocked)
    ? trim(intrinsics, blocked, MAX_URL_LENGTH)
    : undefined
  return {
    kind: 'request-refused',
    errorType: 'unknown',
    message: trim(
      intrinsics,
      `Refused by ${typeof directive === 'string' && directive ? directive : 'the content security policy'}: ${blocked || 'unknown'}`,
      MAX_MESSAGE_LENGTH,
    ),
    ...(url === undefined ? {} : { url }),
  } satisfies FrameErrorReport
}

/** Template literals convert with the engine's own `ToString`, which no fragment can patch. */
function errorKey(error: FrameErrorReport) {
  return `${error.kind}\u0000${error.errorType}\u0000${error.message}\u0000${error.url ?? ''}\u0000${error.line ?? ''}\u0000${error.column ?? ''}`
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
  const intrinsics = captureIntrinsics(frame)
  const setTimer = frame.setTimeout.bind(frame)
  const seen = new Set<string>()
  let seenCount = 0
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
    if (intrinsics.setHas(seen, key) || seenCount >= MAX_DISTINCT_ERRORS) {
      pendingRepeats += 1
      if (!flushScheduled) {
        flushScheduled = true
        setTimer(flushRepeats, REPEAT_FLUSH_MS)
      }
      return
    }
    intrinsics.setAdd(seen, key)
    seenCount += 1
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
      return intrinsics.isElement(target)
        ? resourceError(intrinsics, target)
        : scriptError(intrinsics, event)
    }),
    true,
  )
  frame.addEventListener(
    'unhandledrejection',
    guarded((event: PromiseRejectionEvent) => {
      const reason: unknown = event.reason
      return {
        kind: 'unhandled-rejection',
        errorType: builtInErrorType(intrinsics, reason),
        message: textOf(intrinsics, reason, 'Unhandled promise rejection'),
      } satisfies FrameErrorReport
    }),
  )
  frame.addEventListener(
    'securitypolicyviolation',
    guarded((event: SecurityPolicyViolationEvent) => policyViolation(intrinsics, event)),
    true,
  )
}
