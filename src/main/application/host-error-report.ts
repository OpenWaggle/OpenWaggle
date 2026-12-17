import type { ErrorReportOrigin } from '../ports/error-reporter'
import { RunStartRefused } from '../ports/session-control-run-executor'

/**
 * Handled Session Host errors that error reports should carry (ADR 0045, ADR 0030 amendment
 * 2026-12-14). Until then the Host reported only crashes and startup failures, so a Host bug
 * that ended as an ordinary failed Run, or a broken Hive rule, never reached anyone. The process
 * entry installs the reporter (`installHostErrorReporter`); without one nothing is sent.
 */
type HostErrorReporter = (error: unknown, origin?: ErrorReportOrigin) => void

let installedReporter: HostErrorReporter | null = null

export function installHostErrorReporter(reporter: HostErrorReporter) {
  installedReporter = reporter
  return () => {
    if (installedReporter === reporter) installedReporter = null
  }
}

/** The Hive rules the Host checks after the fact; each name is the whole report message. */
export const HOST_INVARIANTS = {
  /**
   * A Worker Run its parent's agent sent ended and the parent got no update: it would sleep
   * until the person asked, as in the PR #610 Hive.
   */
  workerRunUnsignalled: 'hive.worker_run_unsignalled',
} as const

type HostInvariant = (typeof HOST_INVARIANTS)[keyof typeof HOST_INVARIANTS]

/** A broken Host rule. Its message is a fixed invariant name, so the report may keep it. */
export class HostInvariantViolation extends Error {
  override readonly name = 'HostInvariantViolation'

  constructor(invariant: HostInvariant) {
    super(invariant)
  }
}

export function reportHostInvariantViolation(invariant: HostInvariant) {
  installedReporter?.(new HostInvariantViolation(invariant), 'application')
}

/**
 * A Run executor failure the coordinator turns into a failed Run: a Host defect, not a provider
 * failure, which Pi reports as the Run's own error. Reported by its type and code only, since its
 * message may quote a path or a command.
 */
export function reportRunExecutorFailure(cause: unknown) {
  // A refused start was already shown to the person as the Run's error.
  if (cause instanceof RunStartRefused) return
  installedReporter?.(cause)
}
