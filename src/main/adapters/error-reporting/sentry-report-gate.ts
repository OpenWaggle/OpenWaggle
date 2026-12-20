/**
 * What every OpenWaggle Sentry adapter applies to a report before it leaves the machine (ADR
 * 0045): the Electron SDK's in the desktop app and its Electron Host, the Node SDK's in a Node
 * Host (ADR 0090). Vendor-neutral: it reads `@sentry/core`'s event types only.
 */
import type { ErrorEvent, Event, EventHint } from '@sentry/core'
import {
  ERROR_REPORT_ORIGIN_TAG,
  isErrorReportOrigin,
} from '@shared/error-reporting/error-report-constants'
import { scrubErrorReportEvent } from '@shared/error-reporting/error-report-scrubbing'
import type { ErrorReportOrigin } from '../../ports/error-reporter'

/** Tag naming the OpenWaggle process that reported an error. */
export const PROCESS_TAG = 'openwaggle.process'

/**
 * Event hint data naming the origin an adapter reported an error with. It is the only source of a
 * report's origin tag: a renderer can set scope tags over the SDK's IPC bridge, and a hint never
 * crosses it.
 */
export const REPORTED_ORIGIN_HINT_KEY = 'openwaggleReportedOrigin'

/** What a report may carry and when it may leave. */
export interface SentryReportGateInput {
  readonly homeDirectory: string
  readonly temporaryDirectory: string
  /** Whether a report may leave the machine right now. */
  readonly isEnabled: () => boolean
}

/** The hint an adapter's own capture passes for `origin`. */
export function reportedOriginHint(origin?: ErrorReportOrigin) {
  return origin ? { data: { [REPORTED_ORIGIN_HINT_KEY]: origin } } : {}
}

function reportedOrigin(hint: EventHint) {
  const data: unknown = hint.data
  const origin: unknown =
    typeof data === 'object' && data !== null
      ? Reflect.get(data, REPORTED_ORIGIN_HINT_KEY)
      : undefined
  return isErrorReportOrigin(origin) ? origin : undefined
}

/**
 * Replaces any origin tag with the one the adapter's own capture gave, or removes it. An
 * `application` origin keeps the message text, so a tag from the scope, which a renderer page can
 * set, or from a renderer's own report must never count.
 */
function keepReportedOriginOnly(event: Event, hint: EventHint) {
  if (event.tags) delete event.tags[ERROR_REPORT_ORIGIN_TAG]
  const origin = reportedOrigin(hint)
  if (origin) event.tags = { ...event.tags, [ERROR_REPORT_ORIGIN_TAG]: origin }
}

/**
 * `beforeSend`, and the record of what it let through: an event is dropped while reporting is
 * off, otherwise scrubbed, and the transport sends no event it did not scrub.
 */
export function sentryReportGate(input: SentryReportGateInput) {
  const scrubbed = new WeakSet<object>()
  const beforeSend = <Report extends ErrorEvent>(event: Report, hint: EventHint) => {
    if (!input.isEnabled()) return null
    keepReportedOriginOnly(event, hint)
    scrubErrorReportEvent(event, {
      homeDirectory: input.homeDirectory,
      temporaryDirectory: input.temporaryDirectory,
      originalException: hint.originalException,
    })
    scrubbed.add(event)
    return event
  }
  const wasScrubbed = (event: unknown) =>
    typeof event === 'object' && event !== null && scrubbed.has(event)
  return { beforeSend, wasScrubbed }
}

/** Waits for an SDK's flush, which can take up to twice its timeout, for `timeoutMs` at most. */
export async function flushWithin(
  flush: (timeoutMs: number) => PromiseLike<boolean>,
  timeoutMs: number,
) {
  let timer: ReturnType<typeof setTimeout> | undefined
  const deadline = new Promise<void>((resolve) => {
    timer = setTimeout(resolve, timeoutMs)
  })
  try {
    await Promise.race([flush(timeoutMs), deadline])
  } finally {
    clearTimeout(timer)
  }
}
