/**
 * What an active Run has done so far, observed live by the Session Host that runs it (#667). A
 * Run stores its transcript nodes only when it settles, so `turns` reports `nodeCount: 0` for an
 * active Run however long it has worked; these counts are the live progress instead. They are kept
 * in the Host's memory only: they start at zero when the Run starts in this Host process and go
 * when it settles.
 */
export interface SessionRunActivity {
  /** Host time (epoch ms) of the Run's latest event: streamed text, a tool call, a tool's output. */
  readonly lastActivityAt: number
  /** Assistant responses the Run has finished so far. */
  readonly assistantMessages: number
  /** Tool calls the Run has finished so far (a tool's own nested calls are not counted). */
  readonly toolCalls: number
  /** The tool call still running, when one is: a long call that prints nothing sends no events. */
  readonly runningTool?: { readonly name: string; readonly startedAt: number }
}

/** Who started a Run, by its caller (`authorCallerId ?? callerId`, as desktop notifications read it). */
export type SessionRunStarterKind =
  /** The person: the desktop app or their own CLI. */
  | 'user'
  /** An agent in another OpenWaggle Session, such as a parent or the Queen; `sessionId` names it. */
  | 'session-agent'
  /** An access profile (CLI) or an MCP client. */
  | 'client'
  | 'other'

export interface SessionRunStarter {
  readonly kind: SessionRunStarterKind
  readonly callerId: string
  /** The Session whose agent started the Run, for `session-agent`. */
  readonly sessionId?: string
  /** The Host started the Run on a parent for Worker updates, acting as this caller. */
  readonly hiveWake?: true
}

/**
 * Who stopped an interrupted Run, as its transcript names it (#667). The Host resolves the caller
 * it stored on the Run: the person (the desktop app or their own CLI), the app's update (Restart
 * now), a Session Host restart, the Hive's Queen or another Session's agent by title, or an access profile or MCP client.
 * A Run the Host stopped as it shut down or lost has none.
 */
export type SessionRunStopper =
  | { readonly kind: 'user' }
  | { readonly kind: 'app-update' }
  /** A Session Host restart the person asked for (ADR 0109). */
  | { readonly kind: 'host-restart' }
  | { readonly kind: 'queen' }
  /** Another Session's agent; no title when that Session is gone. */
  | { readonly kind: 'session'; readonly title?: string }
  /** An access profile, by name, or an MCP client. */
  | { readonly kind: 'client'; readonly name?: string }
