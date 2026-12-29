import type {
  InlineVisualizationFrameEndReason,
  InlineVisualizationFrameError,
} from '@shared/types/inline-visualization'
import type { JsonValue } from '@shared/types/json'
import { reportInlineVisualizationDiagnostics } from '../state/inline-visualization-diagnostics'
import { createFrameLiveness } from './inline-visualization-frame-liveness'
import { createStateCoalescer } from './inline-visualization-frame-state-coalescer'
import { createHeightFollower } from './inline-visualization-height-follower'

export const DEFAULT_VISUALIZATION_HEIGHT = 320
/** The host keeps this many distinct errors for the badge; the runtime posts no more than 20. */
const MAX_KEPT_ERRORS = 20

const SOURCE_UNAVAILABLE_REASONS = [
  'invalid-path',
  'missing',
  'too-large',
  'read-failed',
  'session-missing',
] as const

function sourceUnavailableReason(reason: string) {
  return SOURCE_UNAVAILABLE_REASONS.find((known) => known === reason) ?? 'read-failed'
}

export interface LoggedInlineVisualizationFrameError {
  /** Grows with every error and repeat the frame reported, so it names this entry for a list key. */
  readonly id: number
  readonly error: InlineVisualizationFrameError
}

/** What a frame reported without ending: the distinct errors, and how many happened in all. */
export interface InlineVisualizationFrameErrorLog {
  readonly count: number
  readonly errors: readonly LoggedInlineVisualizationFrameError[]
}

export const EMPTY_FRAME_ERROR_LOG: InlineVisualizationFrameErrorLog = { count: 0, errors: [] }

/** What the frame's controls read when they run: the latest render's, never one captured earlier. */
export interface FrameCallbacks {
  readonly registrationId: string | null
  readonly onDismiss: () => void
  readonly onUnavailable: (reason: string) => void
  readonly onStateChange: (state: JsonValue | null) => void
}

interface FrameControlSetters {
  readonly setErrorReason: (reason: string | null) => void
  readonly setErrorLog: (
    update: (log: InlineVisualizationFrameErrorLog) => InlineVisualizationFrameErrorLog,
  ) => void
  readonly setHeight: (height: number) => void
}

/*
 * The frame's timers and coalescing, created once per mount (in a `useState` initializer) and
 * reading the latest callbacks, which each commit hands it (`adoptCallbacks`). Their identity
 * used to come from compiler memoization on the callbacks; the layout effect that sets `frame.src` depends on them, so a new
 * callback, or the compiler bailing out of the hook (the build runs with `panicThreshold: 'none'`),
 * reloaded the visualization on every render (PR #391 review R2 P3-10).
 */
export function createFrameControls(
  initial: FrameCallbacks,
  instanceId: string,
  setters: FrameControlSetters,
) {
  let callbacks = initial
  let ended = false
  let loaded = false
  const follower = createHeightFollower(DEFAULT_VISUALIZATION_HEIGHT, setters.setHeight)
  const state = createStateCoalescer((next) => {
    callbacks.onStateChange(next)
  })
  const liveness = createFrameLiveness(() => {
    endFrame('unresponsive')
  })
  const stop = () => {
    liveness.stop()
    state.clear()
  }
  /** Only the first reason counts: a frame is ended once. */
  function endFrame(reason: InlineVisualizationFrameEndReason) {
    if (ended) return
    ended = true
    // What the visualization last reported is kept: Retry restores it (ADR 0111).
    state.flush()
    stop()
    setters.setErrorReason(reason)
    reportInlineVisualizationDiagnostics({ kind: 'ended', instanceId, reason })
    callbacks.onUnavailable(reason)
  }

  return {
    /** This commit's callbacks and registration, for everything the controls run later. */
    adoptCallbacks: (next: FrameCallbacks) => {
      callbacks = next
    },
    onDismiss: () => {
      callbacks.onDismiss()
    },
    /** A frame's document is about to load. */
    begin: () => {
      stop()
      ended = false
      loaded = false
      setters.setErrorLog(() => EMPTY_FRAME_ERROR_LOG)
      liveness.begin(callbacks.registrationId !== null)
    },
    /** The frame could not be reached at all. */
    unreachable: () => {
      endFrame('unresponsive')
    },
    endFrame,
    /** The host could not read the source: the frame shows why instead of a visualization. */
    sourceUnavailable: (reason: string) => {
      if (ended) return
      ended = true
      stop()
      setters.setErrorReason(reason)
      reportInlineVisualizationDiagnostics({
        kind: 'source-unavailable',
        instanceId,
        reason: sourceUnavailableReason(reason),
      })
      callbacks.onUnavailable(reason)
    },
    bootstrapped: (ping: () => void) => {
      liveness.bootstrapped(ping)
    },
    readyReceived: (ping: () => void) => {
      if (liveness.ready(ping)) reportInlineVisualizationDiagnostics({ kind: 'ready', instanceId })
    },
    alive: liveness.alive,
    /** The iframe's `load` event: a second one, once the runtime was alive, is a navigation. */
    frameLoaded: (runtimeAlive: boolean) => {
      if (!runtimeAlive) return
      if (loaded) endFrame('navigated')
      loaded = true
    },
    errorReported: (error: InlineVisualizationFrameError) => {
      setters.setErrorLog((log) => ({
        count: log.count + 1,
        errors: [...log.errors, { id: log.count + 1, error }].slice(-MAX_KEPT_ERRORS),
      }))
      reportInlineVisualizationDiagnostics({ kind: 'error', instanceId, error })
    },
    errorRepeated: (count: number) => {
      setters.setErrorLog((log) => ({ ...log, count: log.count + count }))
    },
    reportHeight: follower.report,
    resetHeight: () => {
      follower.reset(DEFAULT_VISUALIZATION_HEIGHT)
      setters.setHeight(DEFAULT_VISUALIZATION_HEIGHT)
    },
    stop,
    dispose: () => {
      stop()
      follower.dispose()
    },
    clearPendingState: state.clear,
    flushStateChange: state.flush,
    scheduleStateChange: state.schedule,
  }
}
