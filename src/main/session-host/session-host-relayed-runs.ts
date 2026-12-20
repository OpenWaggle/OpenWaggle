import type { BackgroundRunSnapshot } from '@shared/types/background-run'
import type { SessionId } from '@shared/types/brand'
import { durableSessionRunId } from '../domain/session-control/root-session-project-reach'

/*
 * The Runs the renderer bridge relayed, for the settlements a lost stretch of the Host's events
 * hid: a resync, or a Run's start the bridge relays while its buffer still holds the Run before.
 * Every settlement it makes up names the Run's durable id, the classic Run behind a requested
 * Waggle (`waggle-of-<X>` settles as X), as the Host's own settlements do.
 */

/** The Run whose hand-off to a queued Follow-up the bridge relayed, by Session (durable id). */
const handedOffRunIds = new Map<SessionId, string>()

/** Whether two Run ids, the one the bridge relayed and the Host's, name different Runs. */
export function namesAnotherRun(relayed: string | undefined, current: string | undefined) {
  return (
    relayed !== undefined &&
    current !== undefined &&
    durableSessionRunId(relayed) !== durableSessionRunId(current)
  )
}

/** The Host's settlement of a Run the bridge relays: a hand-off to the next is remembered. */
export function noteRelayedSettlement(sessionId: SessionId, runId: string, continues: boolean) {
  if (continues) handedOffRunIds.set(sessionId, durableSessionRunId(runId))
  else handedOffRunIds.delete(sessionId)
}

/**
 * The settlement the bridge relays for the Run its buffer held (`runId`, unknown from an older
 * Host), which settled unseen: handing off to the Run the Host runs now (`continues`), or with the
 * Session idle. `null` when it already relayed that hand-off; the idle Session is settled unnamed
 * then, its Run's own settlement having gone by.
 */
export function missedSettlement(
  sessionId: SessionId,
  runId: string | undefined,
  continues: boolean,
) {
  const handedOff = handedOffRunIds.get(sessionId)
  handedOffRunIds.delete(sessionId)
  const durable = runId === undefined ? undefined : durableSessionRunId(runId)
  const relayed = durable === undefined || durable === handedOff
  if (continues) {
    return (relayed ? null : { runId: durable, continues: true }) satisfies {
      readonly runId?: string
      readonly continues?: true
    } | null
  }
  return (relayed ? {} : { runId: durable }) satisfies {
    readonly runId?: string
    readonly continues?: true
  } | null
}

/**
 * The settlement of a Run the bridge relayed that a resync's snapshot no longer has, the Session
 * now idle. After a `host-restarted` resync the Run ended with the Host that ran it, which this
 * window noticed only once the next Host was up (its probe found that Host listening), so it
 * settles as lost with its Host, as `settleRunsLostWithHost` settles it.
 */
export function vanishedRunSettlement(
  sessionId: SessionId,
  runId: string | undefined,
  hostRestarted: boolean,
) {
  return {
    ...missedSettlement(sessionId, runId, false),
    ...(hostRestarted ? { hostLost: true as const } : {}),
  }
}

/**
 * Whether the bridge's buffer for the Session names no Run while the Host's does, and the Run is
 * past its worktree launch: the buffer came from the launch's progress, which streams before the
 * Run starts, and the Run's start was in the events the resync lost. The renderer never learned
 * the Run was active, and its chat showed nothing until the Run settled. The Host names the Run
 * from the moment it starts it, so during the launch the start is still to come, and it arrives
 * live. Between the launch's end and Pi's start it is still to come too; announced then, Pi's own
 * start follows under the same id and the renderer takes it as the same Run. An older Host's
 * snapshot names no Run either; that one was announced when the bridge first found it.
 */
export function startNeverRelayed(relayed: string | undefined, snapshot: BackgroundRunSnapshot) {
  return (
    relayed === undefined &&
    snapshot.runId !== undefined &&
    snapshot.worktreeLaunch?.status !== 'running'
  )
}
