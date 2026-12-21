import type { AgentLoopInteraction } from '@shared/types/agent-loop-interaction'
import type {
  LocalSessionCommandPayload,
  LocalSessionCommandResult,
} from '@shared/types/local-session-protocol'
import type {
  SessionHostEventCursor,
  SessionHostEventEnvelope,
} from '@shared/types/session-host-event'
import type { AgentTransportEvent } from '@shared/types/stream'
import type { LocalSessionCliClientInput } from './local-session-cli-client'
import { readFinalReply, RunCliReplyGap } from './run-cli-final-reply'
import { RunCliInterrupts } from './run-cli-interrupts'
import { RunCliOutput, type RunCliOutputSinks } from './run-cli-output'
import { RunCliPresenter } from './run-cli-presenter'
import { RunCliQuestions } from './run-cli-questions'
import { RunCliRunStatus } from './run-cli-run-status'
import {
  classifyStateChange,
  type RunSettlement,
  type RunTarget,
  settlementForTerminalEvent,
} from './run-cli-settlement'
import { SESSION_CLI_EXIT } from './session-cli-exit-status'
import type {
  LocalSessionWatchInput,
  LocalSessionWatchResult,
} from './session-host/local-session-event-client'
import { sessionsCliStreamRecordLine } from './sessions-cli-output'
import { watchEventRecord, watchEventSessionId } from './sessions-cli-watch-records'

/** Events buffered before the launch response names the new Session. */
export const RUN_CLI_PENDING_EVENT_LIMIT = 10_000

export interface RunCliSessionDependencies extends RunCliOutputSinks {
  readonly execute: (
    input: LocalSessionCliClientInput & { readonly payload: LocalSessionCommandPayload },
  ) => Promise<LocalSessionCommandResult>
  readonly watch: (input: LocalSessionWatchInput) => Promise<LocalSessionWatchResult>
  /** Whether questions can be answered from this terminal. */
  readonly interactive: boolean
  readonly ask: (question: string, signal: AbortSignal) => Promise<string>
  /** Tests only: replaces `RUN_CLI_HOST_CHECK_INTERVAL_MS`. */
  readonly streamCheckIntervalMs?: number
}

/**
 * One `openwaggle run` invocation. Events that arrive between subscribing and learning the
 * launched Session's identity are buffered, so the first output of the Run is never lost.
 */
export class RunCliSession {
  readonly output: RunCliOutput
  private readonly presenter: RunCliPresenter
  private readonly questions: RunCliQuestions
  private readonly watchAbort = new AbortController()
  private readonly pendingEvents: SessionHostEventEnvelope[] = []
  private readonly preexistingSessions = new Set<string>()
  private pendingEventsOverflowed = false
  private target: RunTarget | null = null
  private readonly interrupts: RunCliInterrupts
  private readonly runStatus: RunCliRunStatus
  private settled = false
  /** The last point of the stream this command saw, where a new stream can continue. */
  private lastCursor: SessionHostEventCursor | undefined
  private readonly replyGap = new RunCliReplyGap()
  private receivedEvents = 0
  private otherRunId: string | null = null
  /** The Run's final `agent_end`, used when the Host goes away before settling the Run. */
  private terminalEvent: Extract<AgentTransportEvent, { readonly type: 'agent_end' }> | null = null
  private resolveSettlement: (settlement: RunSettlement) => void = () => undefined
  readonly settlement = new Promise<RunSettlement>((resolve) => {
    this.resolveSettlement = resolve
  })

  private readonly clientInput: LocalSessionCliClientInput
  private readonly jsonl: boolean
  private readonly dependencies: RunCliSessionDependencies

  constructor(
    clientInput: LocalSessionCliClientInput,
    jsonl: boolean,
    dependencies: RunCliSessionDependencies,
  ) {
    this.clientInput = clientInput
    this.jsonl = jsonl
    this.dependencies = dependencies
    this.output = new RunCliOutput(dependencies, () => this.stdoutClosed())
    this.presenter = new RunCliPresenter({
      reply: (text) => this.output.reply(text),
      stderr: (text) => this.output.stderr(text),
    })
    this.questions = new RunCliQuestions({
      clientInput,
      execute: dependencies.execute,
      ask: dependencies.ask,
      interactive: dependencies.interactive,
      output: this.output,
      presenter: this.presenter,
      status: (text) => this.status(text),
      onPromptInterrupted: () => this.requestInterrupt(),
    })
    const execute = (payload: LocalSessionCommandPayload) =>
      dependencies.execute({ ...clientInput, payload })
    this.interrupts = new RunCliInterrupts({
      execute,
      settle: (settlement) => this.settle(settlement),
      status: (text) => this.status(text),
    })
    this.runStatus = new RunCliRunStatus({
      execute,
      settle: (settlement) => this.settle(settlement),
      isSettled: () => this.settled,
      status: (text) => this.status(text),
      ...(dependencies.streamCheckIntervalMs === undefined
        ? {}
        : { hostCheckIntervalMs: dependencies.streamCheckIntervalMs }),
    })
  }

  /** Progress for people. JSONL consumers get the same facts in the final record. */
  status(text: string) {
    if (!this.jsonl) this.presenter.status(text)
  }

  watch(onSubscribed: () => void, after?: SessionHostEventCursor) {
    return this.dependencies.watch({
      ...this.clientInput,
      ...(after ? { after } : {}),
      signal: this.watchAbort.signal,
      onSnapshot: (activeRuns) => {
        for (const run of activeRuns) this.preexistingSessions.add(run.sessionId)
      },
      onCursor: (cursor) => {
        this.lastCursor = cursor
        onSubscribed()
      },
      onEvent: (event) => {
        this.lastCursor = event.cursor
        this.receivedEvents += 1
        this.runStatus.noteEvent()
        if (this.target) this.handle(event, this.target)
        else this.buffer(event)
      },
    })
  }

  private buffer(event: SessionHostEventEnvelope) {
    const sessionId = watchEventSessionId(event)
    if (sessionId === undefined || this.preexistingSessions.has(sessionId)) return
    if (this.pendingEvents.length >= RUN_CLI_PENDING_EVENT_LIMIT) {
      this.pendingEventsOverflowed = true
      return
    }
    this.pendingEvents.push(event)
  }

  /**
   * Opens the stream again after it dropped while the Run went on. From the last point seen, the
   * Host replays what this command missed. When it no longer holds that (`resync-required`), a
   * new stream starts from now, and the reply may miss part: see {@link printMissedReply}.
   */
  resume(previous: LocalSessionWatchResult | undefined) {
    const after = previous?.status === 'resync-required' ? undefined : this.lastCursor
    if (!after) return this.watch(() => this.replyGap.startedWithoutReplay())
    return this.watch(() => this.replyGap.replayed(), after)
  }

  /** The stream ended before the Run settled, so the reply may miss what came after it. */
  streamLost() {
    this.replyGap.streamLost({ replyComplete: this.terminalEvent !== null })
  }

  /** Events received from every stream so far. */
  eventCount() {
    return this.receivedEvents
  }

  stopWatching() {
    this.watchAbort.abort()
    this.questions.cancelAll()
    this.runStatus.stop()
  }

  begin(target: RunTarget, input: { readonly projectPath: string; readonly replayed: boolean }) {
    this.target = target
    this.runStatus.follow(target)
    if (!this.jsonl) {
      this.presenter.started({ sessionId: target.sessionId, projectPath: input.projectPath })
    }
    if (this.pendingEventsOverflowed) {
      this.replyGap.lost()
      this.status("the Session Host was busy, so some of the Run's early output was not shown.")
    }
    for (const event of this.pendingEvents.splice(0)) this.handle(event, target)
    this.interrupts.begin(target)
    // A replayed launch returns the original Run, which may already have ended, and dropped
    // events may have included the Run's settlement.
    if (input.replayed || this.pendingEventsOverflowed) void this.reconcile()
  }

  settle(settlement: RunSettlement) {
    this.settled = true
    this.resolveSettlement(settlement)
  }

  hasSettled() {
    return this.settled
  }

  /**
   * How the Run ended according to its last `agent_end`, for when the stream closed before the
   * Host published the settlement, as when a stopping Host exits right after its last Run.
   */
  settlementFromTerminalEvent() {
    return this.terminalEvent ? settlementForTerminalEvent(this.terminalEvent) : undefined
  }

  requestInterrupt() {
    this.interrupts.request(this.target)
  }

  private stdoutClosed() {
    if (this.target) this.interrupts.send(this.target, { announce: false })
    this.settle({
      exitCode: SESSION_CLI_EXIT.FAILURE,
      message: 'stdout was closed, so the Run was interrupted.',
    })
  }

  /** Give an interrupt already in flight a bounded chance to reach the Host before exiting. */
  interruptDelivered(timeoutMs: number) {
    return this.interrupts.delivered(timeoutMs)
  }

  private handle(event: SessionHostEventEnvelope, target: RunTarget) {
    if (watchEventSessionId(event) !== target.sessionId) return
    const payload = event.payload
    if (!this.belongsToOtherRun(payload, target)) {
      this.replyGap.observe(payload)
      if (this.jsonl) this.output.stdout(sessionsCliStreamRecordLine(watchEventRecord(event)))
      else this.presenter.present(payload)
    }
    if (payload.kind === 'session-transport') return this.handleTransport(payload.event, target)
    const change = classifyStateChange(payload, target)
    if (change === 'reconcile') {
      void this.reconcile()
      return
    }
    if (change) this.settle(change)
  }

  /** Output of a Run that replaced ours in the same Session is not this command's output. */
  private belongsToOtherRun(payload: SessionHostEventEnvelope['payload'], target: RunTarget) {
    if (payload.kind !== 'session-transport') return false
    const event = payload.event
    if (event.type === 'agent_start') {
      this.otherRunId = event.runId === target.runId ? null : event.runId
    }
    const other = this.otherRunId !== null
    if (event.type === 'agent_end' && event.runId === this.otherRunId) this.otherRunId = null
    return other
  }

  private handleTransport(event: AgentTransportEvent, target: RunTarget) {
    if (event.type === 'agent_end' && event.runId === target.runId && !event.willRetry) {
      this.terminalEvent = event
    }
    if (event.type === 'agent_interaction_request' && event.interaction.runId === target.runId) {
      this.queueInteraction(event.interaction)
    }
    if (event.type === 'agent_interaction_resolved') this.questions.resolved(event.interactionId)
  }

  private queueInteraction(interaction: AgentLoopInteraction) {
    if (this.jsonl && !this.dependencies.interactive) return
    this.questions.enqueue(interaction)
  }

  /** Reads the Run's durable status, which settles the command when the Run has ended. */
  reconcile() {
    return this.runStatus.reconcile()
  }

  /**
   * When the stream may have missed part of the reply, prints the Run's final message from the
   * Session's transcript, so the person still gets the answer the Run ended with.
   */
  async printMissedReply(settlement: RunSettlement) {
    const target = this.target
    const stoppedWaiting = this.interrupts.stoppedWaiting()
    const unreachable = settlement.exitCode === SESSION_CLI_EXIT.HOST_UNAVAILABLE
    if (!target || !this.replyGap.missed() || this.jsonl || stoppedWaiting || unreachable) return
    const reply = await readFinalReply(
      (payload) => this.dependencies.execute({ ...this.clientInput, payload }),
      target,
    ).catch(() => undefined)
    if (reply === undefined) return
    this.status("part of the reply did not arrive, so the Run's final message, from the Session:")
    this.presenter.recoveredReply(reply)
  }

  finish(settlement: RunSettlement) {
    if (this.jsonl) {
      this.output.stdout(
        sessionsCliStreamRecordLine({
          kind: 'run-settled',
          sessionId: this.target?.sessionId,
          runId: this.target?.runId,
          exitCode: settlement.exitCode,
          ...(settlement.message ? { message: settlement.message } : {}),
        }),
      )
      return
    }
    this.presenter.endReplyLine()
    if (settlement.message) this.presenter.status(settlement.message)
    if (this.target && this.dependencies.interactive) {
      this.presenter.status(
        `continue with: openwaggle hive follow-up ${this.target.sessionId} --text "..."`,
      )
    }
  }
}
