import type { RunCliSession } from './run-cli-session'
import { type RunTarget, settlementForWatchEnd } from './run-cli-settlement'
import { SESSION_CLI_EXIT } from './session-cli-exit-status'
import type { LocalSessionWatchResult } from './session-host/local-session-event-client'

/** How one subscription to the Run's events ended. */
export type RunCliWatchEnd =
  | { readonly kind: 'ended'; readonly result: LocalSessionWatchResult }
  | { readonly kind: 'failed'; readonly error: unknown }

/** Streams opened again in a row without an event before the command stops following the Run. */
export const RUN_CLI_STREAM_RESUME_LIMIT = 20
/** The longest wait before opening a stream again after another that failed at once. */
const RESUME_BACKOFF_MAX_MS = 5_000
const RESUME_BACKOFF_STEP_MS = 1_000

export function watchEnd(watching: Promise<LocalSessionWatchResult>) {
  return watching.then(
    (result) => ({ kind: 'ended', result }) satisfies RunCliWatchEnd,
    (error: unknown) => ({ kind: 'failed', error }) satisfies RunCliWatchEnd,
  )
}

function lostStream(end: RunCliWatchEnd, target: RunTarget) {
  if (end.kind === 'ended') return settlementForWatchEnd(end.result, target)
  const reason = end.error instanceof Error ? end.error.message : String(end.error)
  return {
    exitCode: SESSION_CLI_EXIT.HOST_UNAVAILABLE,
    message: `lost the Session Host connection: ${reason}`,
  }
}

const wait = (milliseconds: number) =>
  new Promise<void>((resolve) => {
    setTimeout(resolve, milliseconds)
  })

/**
 * Follows the launched Run after its first stream ends. A Host can drop a stream while the Run
 * goes on: it closes a reader that fell behind after a stall, or the connection breaks. While the
 * Run's status says it is still going, or the Host is too busy to say, the stream is opened again;
 * a Host that no longer listens, or a Run that ended, settles the command through the status read.
 * Resolves with a settlement only when the command stops following without one.
 */
export async function followRun(
  session: RunCliSession,
  target: RunTarget,
  firstStream: Promise<RunCliWatchEnd>,
) {
  let end = await firstStream
  let resumedWithoutEvents = 0
  while (true) {
    session.streamLost()
    const fromTerminalEvent = session.settlementFromTerminalEvent()
    if (fromTerminalEvent) return fromTerminalEvent
    if (!session.hasSettled()) await session.reconcile()
    if (session.hasSettled() || resumedWithoutEvents >= RUN_CLI_STREAM_RESUME_LIMIT) {
      return lostStream(end, target)
    }
    if (resumedWithoutEvents === 0) {
      session.status("the Session Host's event stream dropped; following the Run again.")
    }
    // A stream the Host refused at once is not asked for again in a tight loop.
    if (end.kind === 'failed' && resumedWithoutEvents > 0) {
      await wait(Math.min(RESUME_BACKOFF_STEP_MS * resumedWithoutEvents, RESUME_BACKOFF_MAX_MS))
    }
    const eventsBefore = session.eventCount()
    end = await watchEnd(session.resume(end.kind === 'ended' ? end.result : undefined))
    resumedWithoutEvents = session.eventCount() > eventsBefore ? 0 : resumedWithoutEvents + 1
  }
}
