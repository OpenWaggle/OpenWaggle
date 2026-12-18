/**
 * The record of a Session Host the boot shim launched for this GUI before the main bundle loaded
 * (src/main/boot/session-host-prelaunch.ts). The shim and the main bundle are built separately, so
 * the record travels on `globalThis` under a registered symbol both copies agree on. This module
 * imports nothing, so the shim can write the record without loading the platform services;
 * `session-host-prelaunch-handoff.ts` reads it for the GUI.
 */
export const SESSION_HOST_PRELAUNCH_KEY = Symbol.for('openwaggle.session-host-prelaunch')

export interface SessionHostPrelaunch {
  /** The profile the Host was launched for; a GUI that resolves another one ignores it. */
  readonly userDataRoot: string
  /** Settles once the launched process has exited, or could not be started. */
  readonly ended: Promise<void>
  readonly hasEnded: () => boolean
  /** The token of the launch claim the shim wrote (`host-launch-claim.ts`); null if it wrote none. */
  readonly launchClaim: string | null
}

export type PrelaunchScope = object

export function isSessionHostPrelaunch(value: unknown): value is SessionHostPrelaunch {
  return (
    typeof value === 'object' &&
    value !== null &&
    'userDataRoot' in value &&
    typeof value.userDataRoot === 'string' &&
    'ended' in value &&
    value.ended instanceof Promise &&
    'hasEnded' in value &&
    typeof value.hasEnded === 'function' &&
    'launchClaim' in value &&
    (typeof value.launchClaim === 'string' || value.launchClaim === null)
  )
}

export function recordSessionHostPrelaunch(
  prelaunch: SessionHostPrelaunch,
  scope: PrelaunchScope = globalThis,
) {
  Reflect.set(scope, SESSION_HOST_PRELAUNCH_KEY, prelaunch)
}
