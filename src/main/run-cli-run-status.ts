import type {
  LocalSessionCommandPayload,
  LocalSessionCommandResult,
} from '@shared/types/local-session-protocol'
import { lookUpRun, type RunLookup } from './run-cli-run-lookup'
import { type RunSettlement, type RunTarget, settlementForHostGone } from './run-cli-settlement'

/**
 * How often a Run whose stream says nothing checks that its Session Host still listens. A Host's
 * end of the connection can outlive the Host, and the stream then never closes.
 */
export const RUN_CLI_HOST_CHECK_INTERVAL_MS = 30_000

export interface RunCliRunStatusInput {
  /** Sends one command to the Session Host as this command's caller. */
  readonly execute: (payload: LocalSessionCommandPayload) => Promise<LocalSessionCommandResult>
  readonly settle: (settlement: RunSettlement) => void
  readonly isSettled: () => boolean
  readonly status: (text: string) => void
  readonly hostCheckIntervalMs?: number
}

function errorMessage(error: unknown) {
  return error instanceof Error ? error.message : String(error)
}

/**
 * Reads the launched Run's durable status, which settles the command when the stream cannot:
 * replacement, replay and deletion end a Run without a settlement event naming it, and a Host that
 * exits can leave its stream open.
 */
export class RunCliRunStatus {
  private target: RunTarget | null = null
  private reconciling: Promise<RunLookup | undefined> | null = null
  private reconcileAgain = false
  private hostCheck: ReturnType<typeof setTimeout> | null = null
  private eventSinceHostCheck = false
  private stopped = false

  private readonly input: RunCliRunStatusInput

  constructor(input: RunCliRunStatusInput) {
    this.input = input
  }

  /** Starts checking on `target` while its stream is silent. */
  follow(target: RunTarget) {
    this.target = target
    this.scheduleHostCheck()
  }

  /** An event arrived, so the Host is still there. */
  noteEvent() {
    this.eventSinceHostCheck = true
  }

  stop() {
    this.stopped = true
    if (this.hostCheck) clearTimeout(this.hostCheck)
    this.hostCheck = null
  }

  /** Reads the status now, or once more after the read already running; settles when it ended. */
  reconcile() {
    const target = this.target
    if (!target) return this.reconciling ?? Promise.resolve(undefined)
    if (this.reconciling) {
      this.reconcileAgain = true
      return this.reconciling
    }
    this.reconciling = this.read(target).finally(() => {
      this.reconciling = null
      if (this.reconcileAgain) {
        this.reconcileAgain = false
        void this.reconcile()
      }
    })
    return this.reconciling
  }

  private scheduleHostCheck() {
    if (this.stopped || this.input.isSettled()) return
    const intervalMs = this.input.hostCheckIntervalMs ?? RUN_CLI_HOST_CHECK_INTERVAL_MS
    this.hostCheck = setTimeout(() => void this.checkHost(), intervalMs)
  }

  /**
   * While the stream is silent, read the Run's status: a Host that no longer listens ends the
   * command, and so does a Run a new Host found ended. A Host too busy to answer is waited for.
   */
  private async checkHost() {
    this.hostCheck = null
    const target = this.target
    if (!target || this.stopped || this.input.isSettled()) return
    if (!this.eventSinceHostCheck) await this.read(target, { quiet: true })
    this.eventSinceHostCheck = false
    this.scheduleHostCheck()
  }

  private async read(target: RunTarget, options = { quiet: false }) {
    try {
      const lookup = await lookUpRun(this.input.execute, target)
      if (lookup.kind === 'settled') this.input.settle(lookup.settlement)
      if (lookup.kind === 'host-gone') this.input.settle(settlementForHostGone())
      if (lookup.kind === 'unknown' && !options.quiet) {
        this.input.status(`could not read the Run's status (${lookup.reason})`)
      }
      return lookup
    } catch (error) {
      if (options.quiet) return undefined
      this.input.status(`could not read the Run's status: ${errorMessage(error)}`)
      return undefined
    }
  }
}
