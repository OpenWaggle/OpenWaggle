import type { TerminalOpenInput } from '@shared/types/terminal'
import {
  normalizeTerminalEnvironment,
  terminalEnvironmentsEqual,
} from '@shared/utils/terminal-environment'
import {
  TerminalNewShellRefusedError,
  type TerminalOpenOptions,
} from '../../ports/terminal-service'
import type { TerminalRecord } from './terminal-records'

/**
 * Pure re-open semantics (ADR 0030, mirroring t3code's Manager.openLocked):
 * the decision for one open request given the terminal's current state.
 */
export type TerminalOpenDecision =
  /** Working path gone: report, never spawn elsewhere. */
  | { readonly kind: 'cwd-missing'; readonly persisted: string }
  /** New terminal or app-restart recovery: replay persisted scrollback. */
  | { readonly kind: 'create'; readonly persisted: string }
  /** Live shell with the same launch context: reuse and resize. */
  | { readonly kind: 'reuse' }
  /** Same launch context while the asynchronous shell spawn is still settling. */
  | { readonly kind: 'reuse-spawning' }
  /** Launch context changed: kill, reset history, respawn. */
  | { readonly kind: 'context-change' }
  /** Dead shell, same Working path: respawn, replay scrollback. */
  | { readonly kind: 'respawn' }
  /** An attach-only open found no shell to attach to: report it ended, start none. */
  | { readonly kind: 'ended'; readonly persisted: string }

export function decideTerminalOpen(
  record: TerminalRecord | undefined,
  input: TerminalOpenInput,
  cwdExists: boolean,
  persistedHistory: string,
) {
  if (!cwdExists) {
    const persisted = record?.scrollback.toString() ?? persistedHistory
    return { kind: 'cwd-missing', persisted } satisfies TerminalOpenDecision
  }
  if (record === undefined) {
    return { kind: 'create', persisted: persistedHistory } satisfies TerminalOpenDecision
  }
  const environmentChanged =
    input.env !== undefined &&
    !terminalEnvironmentsEqual(record.env, normalizeTerminalEnvironment(input.env))
  const launchContextChanged = record.cwd !== input.cwd || environmentChanged
  if (
    record.live !== null &&
    record.exitCode === null &&
    record.termination === null &&
    !launchContextChanged
  ) {
    return { kind: 'reuse' } satisfies TerminalOpenDecision
  }
  if (launchContextChanged) {
    return { kind: 'context-change' } satisfies TerminalOpenDecision
  }
  // A null live process plus a null exit code is the runtime's explicit
  // "spawn in flight" state. Re-opening during that window must attach to the
  // pending shell instead of incrementing the generation and spawning twice.
  if (record.exitCode === null) return { kind: 'reuse-spawning' } satisfies TerminalOpenDecision
  return { kind: 'respawn' } satisfies TerminalOpenDecision
}

/**
 * The decision for an attach-only open (a pane reattaching, ADR 0079): the running or starting
 * shell, whatever its launch context, and never a new one.
 */
export function decideTerminalAttach(
  record: TerminalRecord | undefined,
  input: TerminalOpenInput,
  cwdExists: boolean,
  persistedHistory: string,
) {
  const decision = decideTerminalOpen(record, input, cwdExists, persistedHistory)
  if (decision.kind === 'cwd-missing' || decision.kind === 'reuse') return decision
  if (decision.kind === 'reuse-spawning') return decision
  const runs = record?.exitCode === null && record.termination === null
  if (runs && record.live !== null) return { kind: 'reuse' } satisfies TerminalOpenDecision
  if (runs) return { kind: 'reuse-spawning' } satisfies TerminalOpenDecision
  const persisted = record?.scrollback.toString() ?? persistedHistory
  return { kind: 'ended', persisted } satisfies TerminalOpenDecision
}

/**
 * Throws when the open would start a shell, rather than attach to the one running or starting,
 * and the caller refuses that (a draining Session Host, ADR 0079).
 */
export function refuseRefusedShellStart(
  decision: TerminalOpenDecision,
  options: TerminalOpenOptions,
) {
  const startsShell =
    decision.kind === 'create' || decision.kind === 'respawn' || decision.kind === 'context-change'
  if (startsShell && options.refuseNewShell?.() === true) throw new TerminalNewShellRefusedError()
}
