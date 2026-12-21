import type {
  LocalSessionCommandPayload,
  LocalSessionCommandResult,
} from '@shared/types/local-session-protocol'
import { sessionControlPayload } from './run-cli-interactions'
import { isNoHostListeningError } from './run-cli-run-lookup'
import {
  RUN_CLI_INTERRUPTED_EXIT,
  type RunSettlement,
  type RunTarget,
  settlementForHostGone,
} from './run-cli-settlement'
import { sessionCliResultErrorKind } from './session-cli-exit-status'

export interface RunCliInterruptsInput {
  /** Sends one command to the Session Host as this command's caller. */
  readonly execute: (payload: LocalSessionCommandPayload) => Promise<LocalSessionCommandResult>
  readonly settle: (settlement: RunSettlement) => void
  readonly status: (text: string) => void
}

function errorMessage(error: unknown) {
  return error instanceof Error ? error.message : String(error)
}

/**
 * Ctrl-C for one `openwaggle run`: the first asks the Session Host to interrupt the Run, sent once
 * the Run exists, and a second stops waiting for it.
 */
export class RunCliInterrupts {
  private requests = 0
  private delivery: Promise<boolean> | null = null

  private readonly input: RunCliInterruptsInput

  constructor(input: RunCliInterruptsInput) {
    this.input = input
  }

  /** Whether a second Ctrl-C stopped the command waiting for the Run. */
  stoppedWaiting() {
    return this.requests > 1
  }

  /** Ctrl-C; `target` is null until the launch names the Run. */
  request(target: RunTarget | null) {
    this.requests += 1
    if (this.requests > 1) {
      this.input.settle({
        exitCode: RUN_CLI_INTERRUPTED_EXIT,
        message: 'stopped waiting for the Run.',
      })
      return
    }
    if (target) this.send(target)
    else this.input.status('interrupting once the Run has started…')
  }

  /** Sends the interrupt asked for before the launch named the Run. */
  begin(target: RunTarget) {
    if (this.requests > 0) this.send(target)
  }

  send(target: RunTarget, options = { announce: true }) {
    if (this.delivery) return
    if (options.announce) {
      this.input.status('interrupting the Run (press Ctrl-C again to stop waiting)')
    }
    this.delivery = this.input
      .execute(
        sessionControlPayload({
          operation: 'interrupt',
          sessionId: target.sessionId,
          expectedRunId: target.runId,
        }),
      )
      .then((result) => {
        if (!sessionCliResultErrorKind(result)) return true
        this.input.status('the Run could not be interrupted; it may already have finished.')
        return false
      })
      .catch((error: unknown) => {
        // Nothing listens for the interrupt: the Host is gone, and the Run with it.
        if (isNoHostListeningError(error)) {
          this.input.settle(settlementForHostGone())
          return false
        }
        this.input.status(`interrupt failed: ${errorMessage(error)}`)
        return false
      })
  }

  /** Give an interrupt already in flight a bounded chance to reach the Host before exiting. */
  async delivered(timeoutMs: number) {
    if (!this.delivery) return true
    let timer: ReturnType<typeof setTimeout> | undefined
    const timedOut = new Promise<boolean>((resolve) => {
      timer = setTimeout(() => resolve(false), timeoutMs)
    })
    try {
      return await Promise.race([this.delivery, timedOut])
    } finally {
      clearTimeout(timer)
    }
  }
}
