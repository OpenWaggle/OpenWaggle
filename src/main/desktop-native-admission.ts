import { decodeUnknownOrThrow, Schema } from '@shared/schema'
import type { DesktopNativeRecoveryOutcome } from '@shared/types/openwaggle-desktop-api'
import type { TerminalsInDoubt } from '@shared/types/terminal'
import { createLogger } from './logger'
import { onGuiMachineReconnected, requestGuiMachine } from './session-host/gui-machine-client'
import { broadcastToWindows } from './utils/broadcast'
import { userFacingErrorDetail } from './utils/describe-error'

const logger = createLogger('desktop-native-admission')

/**
 * The window's half: its browser tabs. Terminals run in the Session Host since revision 35, so a
 * window that closed uncleanly leaves none behind (ADR 0079).
 */
const DEFAULT_QUARANTINE_REASON =
  'Desktop tools are paused. The previous OpenWaggle window closed without confirming that what it started had stopped. Sessions remain available, but browser previews, archiving or deleting sessions, and removing worktrees are unavailable. If no Git operation was interrupted, choose Recover desktop tools.'
/** The Session Host's half: terminals it or an older window could not prove stopped. */
const PAUSED = 'Desktop tools are paused.'
const TERMINALS_IN_DOUBT_REASON =
  'Terminals that were running when OpenWaggle stopped unexpectedly may still be running. Archiving or deleting their sessions and removing their worktrees are unavailable. New terminals work. If nothing you started from those terminals is still running, such as a dev server, a file watcher, or a background job, choose Recover desktop tools.'
const LEGACY_TERMINALS_IN_DOUBT_REASON =
  'The previous OpenWaggle version closed without confirming that its terminals had stopped. Archiving or deleting sessions and removing worktrees are unavailable. New terminals work. If nothing you started from its terminals is still running, such as a dev server, a file watcher, or a background job, choose Recover desktop tools.'
const ADMISSION_LANE = 'terminal-admission'

const terminalsInDoubtSchema = Schema.NullOr(
  Schema.Struct({
    ownerKeys: Schema.Array(Schema.String),
    workingPaths: Schema.Array(Schema.String),
    legacy: Schema.Boolean,
  }),
)
const MAX_REASON_LENGTH = 4096
const NO_RECOVERY_MESSAGE =
  'Desktop tools cannot be recovered from this window. Quit and reopen OpenWaggle.'

type DesktopNativeRecovery = () => Promise<void>

/** A recovery that cannot succeed from this window; retrying it would only repeat the failure. */
export class DesktopNativeRecoveryUnavailableError extends Error {
  constructor(message: string, options?: ErrorOptions) {
    super(message, options)
    this.name = 'DesktopNativeRecoveryUnavailableError'
  }
}

/**
 * A transport reconnect or lease timeout cannot prove that old native children exited, so only
 * an explicit user attestation, through the recovery the quarantining caller offers, lifts it.
 */
export function makeDesktopNativeAdmission() {
  let issue: string | null = null
  let recovery: DesktopNativeRecovery | null = null
  let recovering: Promise<DesktopNativeRecoveryOutcome> | null = null

  async function attempt(offered: DesktopNativeRecovery) {
    try {
      await offered()
    } catch (error) {
      return {
        outcome: 'failed',
        // Published to the renderer: redacted and bounded like other user-facing Host failures.
        message: userFacingErrorDetail(
          error instanceof Error ? error.message : 'Desktop tools could not be recovered.',
        ),
        retryable: !(error instanceof DesktopNativeRecoveryUnavailableError),
      } satisfies DesktopNativeRecoveryOutcome
    }
    issue = null
    recovery = null
    return { outcome: 'recovered' } satisfies DesktopNativeRecoveryOutcome
  }

  return {
    quarantine: (
      options: { readonly reason?: string; readonly recover?: DesktopNativeRecovery } = {},
    ) => {
      if (issue !== null) return
      issue = options.reason?.trim().slice(0, MAX_REASON_LENGTH) || DEFAULT_QUARANTINE_REASON
      recovery = options.recover ?? null
    },
    assertAdmission: () => {
      if (issue !== null) throw new Error(issue)
    },
    getIssue: () => issue,
    /** Runs the offered recovery one at a time; a failed attempt stays quarantined. */
    recover: () => {
      if (issue === null) {
        return Promise.resolve({
          outcome: 'recovered',
        }) satisfies Promise<DesktopNativeRecoveryOutcome>
      }
      const offered = recovery
      if (offered === null) {
        return Promise.resolve({
          outcome: 'failed',
          message: NO_RECOVERY_MESSAGE,
          retryable: false,
        }) satisfies Promise<DesktopNativeRecoveryOutcome>
      }
      recovering ??= attempt(offered).finally(() => {
        recovering = null
      })
      return recovering
    },
  }
}

// This state belongs to the GUI process, not the renderer or detached Session Host.
const admission = makeDesktopNativeAdmission()
export const quarantineDesktopNativeAdmission = admission.quarantine
export const assertDesktopNativeAdmission = admission.assertAdmission
export const getDesktopNativeAdmissionIssue = admission.getIssue
export const recoverDesktopNativeAdmission = admission.recover

function terminalsInDoubtReason(inDoubt: TerminalsInDoubt | null) {
  if (inDoubt === null) return null
  return inDoubt.legacy ? LEGACY_TERMINALS_IN_DOUBT_REASON : TERMINALS_IN_DOUBT_REASON
}

/** The refusal code of `TerminalsInDoubtError` on the Session Host. */
const TERMINALS_IN_DOUBT_CODE = 'terminals_in_doubt'
/** How long after a failed read of the terminal half the windows read the notice again. */
const ADMISSION_RETRY_DELAYS_MS = [2_000, 5_000, 15_000, 30_000, 60_000]
let admissionRetries = 0
let admissionRetry: ReturnType<typeof setTimeout> | null = null

/** Asks every window to read the paused-tools notice again. */
function announceDesktopNativeAdmissionChanged() {
  broadcastToWindows('app:native-admission-changed', null)
}

function retryDesktopNativeAdmissionRead() {
  if (admissionRetry !== null) return
  const delay = ADMISSION_RETRY_DELAYS_MS[admissionRetries]
  if (delay === undefined) return
  admissionRetries += 1
  admissionRetry = setTimeout(() => {
    admissionRetry = null
    announceDesktopNativeAdmissionChanged()
  }, delay)
  admissionRetry.unref?.()
}

/**
 * Keeps the notice current with the Session Host: a Host that came back may have stopped with
 * terminals in doubt, so every window reads the notice again (ADR 0079).
 */
export function watchDesktopNativeAdmission() {
  onGuiMachineReconnected(() => {
    admissionRetries = 0
    if (admissionRetry !== null) clearTimeout(admissionRetry)
    admissionRetry = null
    announceDesktopNativeAdmissionChanged()
  })
}

/**
 * A removal the Session Host refused for terminals in doubt: the notice shows the way out, so the
 * windows read it again in case they loaded it before the Host had any.
 */
export function noticeTerminalsInDoubtRefusal(error: unknown) {
  if (
    typeof error === 'object' &&
    error !== null &&
    Reflect.get(error, 'code') === TERMINALS_IN_DOUBT_CODE
  ) {
    announceDesktopNativeAdmissionChanged()
  }
}
/**
 * The paused-tools notice (ADR 0049): the window's browser half and the Session Host's terminal
 * half (ADR 0079), or null when neither is paused. A Host the window cannot read adds nothing
 * now; the windows read the notice again a little later, and when the Host comes back.
 */
export async function readDesktopNativeAdmissionIssue() {
  const browserIssue = getDesktopNativeAdmissionIssue()
  const inDoubt = await requestGuiMachine('terminal:read-in-doubt', ADMISSION_LANE, [])
    .then((answer) => {
      const decoded = decodeUnknownOrThrow(terminalsInDoubtSchema, answer)
      admissionRetries = 0
      return decoded
    })
    .catch((error: unknown) => {
      logger.warn('Could not read the terminals the Session Host has in doubt', {
        error: error instanceof Error ? error.message : String(error),
      })
      retryDesktopNativeAdmissionRead()
      return null
    })
  const terminalIssue = terminalsInDoubtReason(inDoubt)
  if (terminalIssue === null) return browserIssue
  return browserIssue === null ? `${PAUSED} ${terminalIssue}` : `${browserIssue} ${terminalIssue}`
}

/**
 * Choosing Recover is the person's attestation for both halves: the window's browser tabs first,
 * then the terminals the Session Host has in doubt.
 */
export async function recoverDesktopNativeAdmissionWithTerminals() {
  const browser = await recoverDesktopNativeAdmission()
  if (browser.outcome === 'failed') return browser
  try {
    await requestGuiMachine('terminal:recover-in-doubt', ADMISSION_LANE, [])
  } catch (error) {
    return {
      outcome: 'failed',
      message: userFacingErrorDetail(
        error instanceof Error ? error.message : 'Terminals could not be recovered.',
      ),
      retryable: true,
    } satisfies DesktopNativeRecoveryOutcome
  }
  return browser
}
