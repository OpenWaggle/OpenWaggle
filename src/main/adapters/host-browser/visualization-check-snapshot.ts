import type { InlineVisualizationFrameError } from '@shared/types/inline-visualization'
import type { CheckHostSnapshot } from '../../inline-visualization-assets/check-host/check-host'

/**
 * What the check reads back from its page and from the frame (values crossing from a browser are
 * data, not types: each is checked before use). The page's own side is check-host.ts.
 */

const MISSING = 'missing' as const

interface RawFrameError {
  readonly kind?: unknown
  readonly phase?: unknown
  readonly errorType?: unknown
  readonly message?: unknown
}

interface RawCheckHostSnapshot {
  readonly bootstrapped?: unknown
  readonly ready?: unknown
  readonly endReason?: unknown
  readonly errors?: unknown
  readonly repeatedErrors?: unknown
  readonly height?: unknown
  readonly sourceError?: unknown
  readonly pingsAnswered?: unknown
  readonly pingPending?: unknown
}

function isObject(value: unknown): value is RawCheckHostSnapshot & RawFrameError {
  return typeof value === 'object' && value !== null
}

const ERROR_KINDS = new Set<unknown>([
  'script-error',
  'unhandled-rejection',
  'load-failed',
  'request-refused',
])

function isFrameError(value: unknown): value is InlineVisualizationFrameError {
  return (
    isObject(value) &&
    ERROR_KINDS.has(value.kind) &&
    (value.phase === 'load' || value.phase === 'interaction') &&
    typeof value.errorType === 'string' &&
    typeof value.message === 'string'
  )
}

function endReasonOf(value: unknown) {
  if (value === null) return null
  if (value === 'navigated' || value === 'protocol-lost' || value === 'unresponsive') return value
  return undefined
}

/**
 * The page's snapshot; `'missing'` before the page's script ran; null when what came back is not
 * one (the page was gone or hung).
 */
export function decodeCheckHostSnapshot(value: unknown) {
  if (value === MISSING) return MISSING
  if (!isObject(value)) return null
  const endReason = endReasonOf(value.endReason)
  const { errors, height, sourceError } = value
  if (
    endReason === undefined ||
    typeof value.bootstrapped !== 'boolean' ||
    typeof value.ready !== 'boolean' ||
    !Array.isArray(errors) ||
    typeof value.repeatedErrors !== 'number' ||
    typeof value.pingsAnswered !== 'number' ||
    typeof value.pingPending !== 'boolean' ||
    !(height === null || typeof height === 'number') ||
    !(sourceError === null || typeof sourceError === 'string')
  ) {
    return null
  }
  return {
    bootstrapped: value.bootstrapped,
    ready: value.ready,
    endReason,
    errors: errors.filter(isFrameError),
    repeatedErrors: value.repeatedErrors,
    height,
    sourceError,
    pingsAnswered: value.pingsAnswered,
    pingPending: value.pingPending,
  } satisfies CheckHostSnapshot
}
