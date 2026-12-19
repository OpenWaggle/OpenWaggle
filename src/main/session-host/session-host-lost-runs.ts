import { durableSessionRunId } from '../domain/session-control/root-session-project-reach'
import { clearAgentPhase, clearStreamBuffer, emitRunCompleted } from '../utils/stream-bridge'
import { listStreamBufferSnapshots } from '../utils/stream-buffer'

/**
 * Settles every Run the renderer bridge still relays as active, once the event stream ended and
 * nothing listens at the Host's endpoint any more: the Host exited, and no settlement of those
 * Runs can come. Each is marked `hostLost`, so the window says the Session Host stopped before
 * the Run finished; the Host that starts next records the Run as interrupted by Host loss, and
 * the refreshed Session shows that record instead. A Host that is frozen still listens, and its
 * Runs keep showing as working.
 */
export function settleRunsLostWithHost() {
  for (const snapshot of listStreamBufferSnapshots()) {
    clearStreamBuffer(snapshot.sessionId)
    clearAgentPhase(snapshot.sessionId)
    emitRunCompleted(snapshot.sessionId, {
      ...(snapshot.runId === undefined ? {} : { runId: durableSessionRunId(snapshot.runId) }),
      hostLost: true,
    })
  }
}

/** Whether the bridge relays any Run as active: only then is the Host's endpoint worth probing. */
export function relaysActiveRuns() {
  return listStreamBufferSnapshots().length > 0
}
