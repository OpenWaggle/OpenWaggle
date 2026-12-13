import type {
  TerminalActivitySnapshot,
  TerminalAttachResult,
  TerminalCloseAssessment,
  TerminalId,
  TerminalInputIdentity,
  TerminalInputIntent,
  TerminalInputReleaseResult,
  TerminalKey,
  TerminalOpenInput,
  TerminalOwnerKey,
  TerminalOwnerMigrationResult,
  TerminalSurfaceId,
  TerminalWriteResult,
} from '@shared/types/terminal'
import { Context } from 'effect'
import type { Effect as EffectType } from 'effect/Effect'

export type TerminalServiceError = Error

/** How one open may go further than attaching to the terminal's running shell. */
export interface TerminalOpenOptions {
  /**
   * Asked when the open would start a shell: true refuses it with `TerminalNewShellRefusedError`.
   * A draining Session Host attaches to running shells but starts none (ADR 0079).
   */
  readonly refuseNewShell?: () => boolean
}

/** An open that would have started a shell while the Session Host drains for an update. */
export class TerminalNewShellRefusedError extends Error {
  readonly code = 'host_draining'
  readonly retryable = true

  constructor() {
    super('OpenWaggle is restarting its Session Host. Open the terminal again once it is back.')
    this.name = 'TerminalNewShellRefusedError'
  }
}

/** A terminal request whose arguments the Session Host refuses, such as a size out of range. */
export class TerminalRequestInvalidError extends Error {
  readonly retryable = false

  constructor(issue: string) {
    super(`The terminal request is not valid: ${issue}`)
    this.name = 'TerminalRequestInvalidError'
  }
}

export type TerminalMutationScope =
  | { readonly kind: 'owner'; readonly ownerKey: TerminalOwnerKey }
  | { readonly kind: 'path'; readonly directoryPath: string }

/**
 * Owns every Session terminal's shell process and its persisted scrollback
 * (ADR 0030). It runs in the Session Host (ADR 0079). Opening is idempotent: a live shell with the same launch
 * context is reused, a dead shell respawns on demand, a changed launch
 * context restarts the shell so the terminal always reflects its session's
 * Working path.
 */
export interface TerminalServiceShape {
  /** Bounded global child-process metadata for every terminal record. */
  readonly getActivitySnapshot: () => EffectType<TerminalActivitySnapshot, TerminalServiceError>
  /** Idempotently open (or re-attach to) one terminal and return its snapshot. */
  readonly open: (
    input: TerminalOpenInput,
    options?: TerminalOpenOptions,
  ) => EffectType<TerminalAttachResult, TerminalServiceError>
  /** Write or queue user input, returning explicit acceptance or rejection. */
  readonly write: (
    ownerKey: TerminalOwnerKey,
    terminalId: TerminalId,
    data: string,
    identity?: TerminalInputIdentity,
    intent?: TerminalInputIntent,
  ) => EffectType<TerminalWriteResult, TerminalServiceError>
  /** Explicitly release queued input for a shell without supported integration. */
  readonly sendInputNow: (
    ownerKey: TerminalOwnerKey,
    terminalId: TerminalId,
    incarnation?: string,
  ) => EffectType<TerminalInputReleaseResult, TerminalServiceError>
  /** Acknowledge one renderer output write; stale generations are ignored. */
  readonly acknowledgeOutput: (
    ownerKey: TerminalOwnerKey,
    terminalId: TerminalId,
    outputGeneration: number,
    endOffset: number,
  ) => EffectType<void, TerminalServiceError>
  /** Atomically rekey a draft terminal group to its born Session owner. */
  readonly migrateOwner: (
    fromOwnerKey: TerminalOwnerKey,
    toOwnerKey: TerminalOwnerKey,
  ) => EffectType<TerminalOwnerMigrationResult, TerminalServiceError>
  /** Resize a live terminal. Unknown or dead terminals are ignored. */
  readonly resize: (
    ownerKey: TerminalOwnerKey,
    terminalId: TerminalId,
    cols: number,
    rows: number,
  ) => EffectType<void, TerminalServiceError>
  /** Clear the live terminal's screen and its persisted scrollback. */
  readonly clear: (
    ownerKey: TerminalOwnerKey,
    terminalId: TerminalId,
  ) => EffectType<void, TerminalServiceError>
  /** Kill and respawn the shell with the given launch context; scrollback resets. */
  readonly restart: (
    input: TerminalOpenInput,
  ) => EffectType<TerminalAttachResult, TerminalServiceError>
  /** Classify whether closing would stop active or uncertain work. */
  readonly assessClose: (
    ownerKey: TerminalOwnerKey,
    terminalId: TerminalId,
  ) => EffectType<TerminalCloseAssessment, TerminalServiceError>
  /** Kill one terminal, optionally deleting its persisted scrollback. */
  readonly close: (
    ownerKey: TerminalOwnerKey,
    terminalId: TerminalId,
    deleteHistory: boolean,
  ) => EffectType<void, TerminalServiceError>
  /** Kill and clean up every terminal owned by one session or draft. */
  readonly closeAllForOwner: (
    ownerKey: TerminalOwnerKey,
    deleteHistory: boolean,
  ) => EffectType<void, TerminalServiceError>
  /** Kill terminals whose shell lives under one path (Session worktree removal). */
  readonly closeAllUnderPath: (
    directoryPath: string,
    deleteHistory: boolean,
  ) => EffectType<void, TerminalServiceError>
  /**
   * Keep terminal admission closed for an owner or path across a larger
   * application transaction, such as durable session or Git worktree removal.
   * The fence lives in this process; the browser half of a removal takes the
   * desktop broker's durable fence around it.
   */
  readonly runWithMutationFence: <A, E, R>(
    scope: TerminalMutationScope,
    operation: EffectType<A, E, R>,
  ) => EffectType<A, E | TerminalServiceError, R>
  /** Register the calling surface (a window page) as watching one terminal's events. */
  readonly attachSurface: (
    terminalKey: TerminalKey,
    surfaceId: TerminalSurfaceId,
  ) => EffectType<void, TerminalServiceError>
  /** Drop one surface's attachment to exactly one terminal (pane unmount). */
  readonly detachTerminal: (
    ownerKey: TerminalOwnerKey,
    terminalId: TerminalId,
    surfaceId: TerminalSurfaceId,
  ) => EffectType<void, TerminalServiceError>
  /** Drop every event attachment held by one surface (window closed/reloaded). */
  readonly detachSurface: (surfaceId: TerminalSurfaceId) => EffectType<void, TerminalServiceError>
  /** Whether any terminal record still owns a shell or a process it started. */
  readonly hasLiveTerminals: () => boolean
  /** Kill every terminal, keeping their history: a clean app quit, or a reattach grace that ended. */
  readonly closeAll: () => EffectType<void, TerminalServiceError>
}

export class TerminalService extends Context.Service<TerminalService, TerminalServiceShape>()(
  '@openwaggle/TerminalService',
) {}
