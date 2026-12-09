import * as Effect from 'effect/Effect'
import * as Option from 'effect/Option'
import { TerminalOwnershipJournal } from '../ports/terminal-ownership-journal'
import { desktopPathContains } from './desktop-service-policy'

const RECOVER_HINT =
  'If nothing you started from those terminals is still running, choose Recover desktop tools, then try again.'

/**
 * Archive, delete or worktree removal refused while terminals may still run in what it would
 * remove (ADR 0079, ADR 0049): a Session Host stopped without proving its shells stopped, or a
 * desktop app older than revision 35 quit without its receipt. Only the person can lift it.
 */
export class TerminalsInDoubtError extends Error {
  readonly code = 'terminals_in_doubt'

  constructor(subject: 'session' | 'worktree') {
    super(
      subject === 'session'
        ? `Terminals of this session may still be running from before OpenWaggle stopped unexpectedly. ${RECOVER_HINT}`
        : `Terminals in this worktree may still be running from before OpenWaggle stopped unexpectedly. ${RECOVER_HINT}`,
    )
    this.name = 'TerminalsInDoubtError'
  }
}

/** The terminals in doubt, or null; a Host without a terminal journal has none. */
export function readTerminalsInDoubt() {
  return Effect.gen(function* () {
    const journal = yield* Effect.serviceOption(TerminalOwnershipJournal)
    if (Option.isNone(journal)) return null
    return yield* journal.value.readInDoubt()
  })
}

/** The person's attestation through Recover desktop tools: nothing in doubt still runs. */
export function recoverTerminalsInDoubt() {
  return Effect.gen(function* () {
    const journal = yield* Effect.serviceOption(TerminalOwnershipJournal)
    if (Option.isSome(journal)) yield* journal.value.recover()
  })
}

/** Fails when terminals in doubt belong to this Session (or draft owner). */
export function refuseOwnerWithTerminalsInDoubt(ownerKey: string) {
  return Effect.gen(function* () {
    const inDoubt = yield* readTerminalsInDoubt()
    if (inDoubt && (inDoubt.legacy || inDoubt.ownerKeys.includes(ownerKey))) {
      return yield* Effect.fail(new TerminalsInDoubtError('session'))
    }
  })
}

/** Fails when terminals in doubt started inside this folder. */
export function refusePathWithTerminalsInDoubt(directoryPath: string) {
  return Effect.gen(function* () {
    const inDoubt = yield* readTerminalsInDoubt()
    if (
      inDoubt &&
      (inDoubt.legacy ||
        inDoubt.workingPaths.some((workingPath) => desktopPathContains(directoryPath, workingPath)))
    ) {
      return yield* Effect.fail(new TerminalsInDoubtError('worktree'))
    }
  })
}
