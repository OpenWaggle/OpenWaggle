import type { TerminalId, TerminalOwnerKey, TerminalsInDoubt } from '@shared/types/terminal'
import { Context, type Effect } from 'effect'

/** One terminal whose shell this Host started and has not proven stopped. */
export interface TerminalRootRecord {
  readonly ownerKey: TerminalOwnerKey
  readonly terminalId: TerminalId
  readonly workingPath: string
  readonly pid: number
  /** The root process's birth identity, when the platform gave one. */
  readonly processIdentity: string | null
}

/**
 * The Session Host's durable record of the terminals it runs (ADR 0079). If the Host stops
 * without closing them, the next Host finds the record and treats those terminals as in doubt
 * until the person recovers (ADR 0049).
 */
export interface TerminalOwnershipJournalShape {
  /** The terminals this Host instance owns now, replacing what it recorded before. None closes it. */
  readonly record: (roots: readonly TerminalRootRecord[]) => Effect.Effect<void, Error>
  /** Terminals an earlier Host or an older desktop app left in doubt, or null when none are. */
  readonly readInDoubt: () => Effect.Effect<TerminalsInDoubt | null, Error>
  /** The person attested that nothing those terminals started still runs. */
  readonly recover: () => Effect.Effect<void, Error>
}

export class TerminalOwnershipJournal extends Context.Service<
  TerminalOwnershipJournal,
  TerminalOwnershipJournalShape
>()('@openwaggle/TerminalOwnershipJournal') {}
