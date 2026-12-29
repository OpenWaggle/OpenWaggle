import type {
  InlineVisualizationFrameEndReason,
  InlineVisualizationFrameError,
} from '@shared/types/inline-visualization'

/**
 * The page a Visualization check puts the transcript frame in (ADR 0111). It plays the part of the
 * window's host for one frame, with the same rules: the frame's first `bootstrap` message sets its
 * capability, a second document or another capability ends it, no `ready` within ten seconds of
 * the bootstrap ends it, and a heartbeat nobody answers for ten seconds ends it. The page does not
 * act on links, downloads or follow-ups; it records what the frame reports so the check can read
 * it. It mirrors inline-visualization-frame-liveness.ts and inline-visualization-frame-message.ts
 * in the renderer, which cannot be imported here: this runs in the check's browser.
 */

const MESSAGE_PREFIX = 'openwaggle:inline-visualization:'
const MIN_CAPABILITY_LENGTH = 16
const MIN_HEIGHT = 1
const MAX_HEIGHT = 10_000
const MAX_ERROR_MESSAGE_LENGTH = 300
const MAX_ERROR_URL_LENGTH = 500
const MAX_ERROR_TYPE_LENGTH = 40
const MAX_KEPT_ERRORS = 50
const DEFAULT_LOAD_CAP_MS = 60_000
const ERROR_KINDS = new Set([
  'script-error',
  'unhandled-rejection',
  'load-failed',
  'request-refused',
])

export interface CheckHostTimers {
  readonly setTimeout: (callback: () => void, delayMs: number) => unknown
  readonly clearTimeout: (timer: unknown) => void
  readonly setInterval: (callback: () => void, delayMs: number) => unknown
  readonly clearInterval: (timer: unknown) => void
}

export interface CheckHostOptions {
  readonly timers: CheckHostTimers
  readonly unresponsiveMs: number
  readonly heartbeatMs: number
  readonly loadCapMs?: number
  /** Sends a trusted message to the frame (`postMessage` on its window). */
  readonly postToFrame: (message: unknown) => void
  /** The host theme the frame is sent whenever it says it is ready. */
  readonly theme: unknown
}

/** What the check reads from the page. */
export interface CheckHostSnapshot {
  readonly bootstrapped: boolean
  readonly ready: boolean
  readonly endReason: InlineVisualizationFrameEndReason | null
  readonly errors: readonly InlineVisualizationFrameError[]
  /** Errors the frame counted instead of posting. */
  readonly repeatedErrors: number
  /** The last height the frame reported, bounded as the window bounds it. */
  readonly height: number | null
  /** Why the host could not read the source, when the document says so. */
  readonly sourceError: string | null
  /** Heartbeats the frame has answered since the page started. */
  readonly pingsAnswered: number
  /** Whether a heartbeat is waiting for its answer. */
  readonly pingPending: boolean
}

interface RawFrameMessage {
  readonly type?: unknown
  readonly capability?: unknown
  readonly kind?: unknown
  readonly phase?: unknown
  readonly errorType?: unknown
  readonly message?: unknown
  readonly url?: unknown
  readonly line?: unknown
  readonly column?: unknown
  readonly count?: unknown
  readonly height?: unknown
  readonly reason?: unknown
}

function isFrameMessage(value: unknown): value is RawFrameMessage {
  return typeof value === 'object' && value !== null
}

function positiveInteger(value: unknown) {
  return typeof value === 'number' && Number.isInteger(value) && value > 0 ? value : undefined
}

function isFrameErrorKind(kind: string): kind is InlineVisualizationFrameError['kind'] {
  return ERROR_KINDS.has(kind)
}

function frameErrorOf(data: RawFrameMessage) {
  const { kind, phase, errorType, message, url } = data
  if (typeof kind !== 'string' || !isFrameErrorKind(kind)) return null
  if (phase !== 'load' && phase !== 'interaction') return null
  if (typeof errorType !== 'string' || typeof message !== 'string') return null
  const line = positiveInteger(data.line)
  const column = positiveInteger(data.column)
  return {
    kind,
    phase,
    errorType: errorType.slice(0, MAX_ERROR_TYPE_LENGTH),
    message: message.slice(0, MAX_ERROR_MESSAGE_LENGTH),
    ...(line === undefined ? {} : { line }),
    ...(column === undefined ? {} : { column }),
    ...(typeof url === 'string' ? { url: url.slice(0, MAX_ERROR_URL_LENGTH) } : {}),
  } satisfies InlineVisualizationFrameError
}

function boundedHeight(value: unknown) {
  if (typeof value !== 'number' || !Number.isFinite(value)) return null
  return Math.ceil(Math.min(MAX_HEIGHT, Math.max(MIN_HEIGHT, value)))
}

/**
 * The host's liveness rules for one frame (inline-visualization-frame-liveness.ts): a deadline
 * from before the document loads, re-armed by bootstrap and every authenticated message before
 * `ready` (including `pong` answers to the heartbeat started at bootstrap), capped overall by
 * `loadCapMs`. `ready` clears both; after that an unanswered heartbeat ends the frame.
 */
function createLiveness(options: CheckHostOptions, onUnresponsive: () => void) {
  const { timers } = options
  const loadCapMs = options.loadCapMs ?? DEFAULT_LOAD_CAP_MS
  let deadline: unknown = null
  let loadCap: unknown = null
  let heartbeat: unknown = null
  let pingPending = false
  let pingsAnswered = 0
  let ready = false

  const clearDeadline = () => {
    if (deadline === null) return
    timers.clearTimeout(deadline)
    deadline = null
  }
  const clearLoadCap = () => {
    if (loadCap === null) return
    timers.clearTimeout(loadCap)
    loadCap = null
  }
  const stop = () => {
    clearDeadline()
    clearLoadCap()
    if (heartbeat !== null) timers.clearInterval(heartbeat)
    heartbeat = null
    pingPending = false
  }
  const expire = () => {
    stop()
    onUnresponsive()
  }
  const armDeadline = () => {
    clearDeadline()
    deadline = timers.setTimeout(expire, options.unresponsiveMs)
  }
  const pingNow = () => {
    if (ready && !pingPending) {
      pingPending = true
      armDeadline()
    }
    options.postToFrame({ type: `${MESSAGE_PREFIX}health-check` })
  }
  const startHeartbeat = () => {
    if (heartbeat !== null) return
    heartbeat = timers.setInterval(pingNow, options.heartbeatMs)
  }

  return {
    begin: () => {
      stop()
      ready = false
      armDeadline()
      loadCap = timers.setTimeout(expire, loadCapMs)
    },
    /** The runtime started: its page gets the deadline over again and a heartbeat every 5 s. */
    bootstrapped: () => {
      if (ready) return
      armDeadline()
      startHeartbeat()
    },
    /** The page is ready; clears both load deadlines and ensures the heartbeat runs. */
    ready: () => {
      if (ready) return
      ready = true
      clearDeadline()
      clearLoadCap()
      pingPending = false
      startHeartbeat()
    },
    /** Any authenticated message proves the frame runs: re-arms load deadline or answers a ping. */
    alive: () => {
      if (!ready) {
        if (deadline !== null) armDeadline()
        return
      }
      if (!pingPending) return
      pingPending = false
      pingsAnswered += 1
      clearDeadline()
    },
    pingNow,
    stop,
    state: () => ({ pingsAnswered, pingPending, ready }),
  }
}

/** The host's rules for one frame, as a state machine the page feeds with the frame's messages. */
export function createCheckHost(options: CheckHostOptions) {
  let capability: string | null = null
  let bootstrapped = false
  let ended: InlineVisualizationFrameEndReason | null = null
  let loaded = false
  let height: number | null = null
  let repeatedErrors = 0
  let sourceError: string | null = null
  const errors: InlineVisualizationFrameError[] = []

  function end(reason: InlineVisualizationFrameEndReason) {
    if (ended !== null) return
    ended = reason
    liveness.stop()
  }
  const liveness = createLiveness(options, () => {
    end('unresponsive')
  })
  const brokered: Readonly<Record<string, (data: RawFrameMessage) => void>> = {
    ready: () => {
      liveness.ready()
      options.postToFrame({ type: `${MESSAGE_PREFIX}theme`, theme: options.theme })
    },
    'frame-error': (data) => {
      const decoded = frameErrorOf(data)
      if (decoded === null) return
      errors.push(decoded)
      if (errors.length > MAX_KEPT_ERRORS) errors.splice(0, errors.length - MAX_KEPT_ERRORS)
    },
    'error-repeats': (data) => {
      repeatedErrors += positiveInteger(data.count) ?? 0
    },
    resize: (data) => {
      height = boundedHeight(data.height) ?? height
    },
    error: (data) => {
      sourceError = typeof data.reason === 'string' ? data.reason : 'read-failed'
    },
  }
  const handleBootstrap = (value: unknown) => {
    if (typeof value !== 'string' || value.length < MIN_CAPABILITY_LENGTH) return
    if (capability === null) {
      capability = value
      bootstrapped = true
      liveness.bootstrapped()
      return
    }
    // Every document the runtime starts in makes a fresh capability: a new one is a new page.
    if (value !== capability) end('navigated')
  }

  return {
    /** A document is about to load: the load deadline runs from before it navigates. */
    begin: liveness.begin,
    /** One message from the frame's window. */
    handleMessage: (data: unknown) => {
      if (!isFrameMessage(data) || ended !== null) return
      const { type } = data
      if (typeof type !== 'string' || !type.startsWith(MESSAGE_PREFIX)) return
      const name = type.slice(MESSAGE_PREFIX.length)
      if (name === 'bootstrap') {
        handleBootstrap(data.capability)
        return
      }
      if (capability === null) return
      if (data.capability !== capability) {
        end('protocol-lost')
        return
      }
      liveness.alive()
      brokered[name]?.(data)
    },
    /** The iframe's `load` event: a second one, once the runtime was alive, is a navigation. */
    frameLoaded: () => {
      if (!bootstrapped || ended !== null) return
      if (loaded) end('navigated')
      loaded = true
    },
    /** Asks the frame to prove it is alive now, as the heartbeat does every few seconds. */
    pingNow: () => {
      if (ended === null) liveness.pingNow()
    },
    snapshot: () =>
      ({
        bootstrapped,
        ready: liveness.state().ready,
        endReason: ended,
        errors: [...errors],
        repeatedErrors,
        height,
        sourceError,
        pingsAnswered: liveness.state().pingsAnswered,
        pingPending: liveness.state().pingPending,
      }) satisfies CheckHostSnapshot,
  }
}
