/**
 * The Session Host the boot shim launched for this GUI before the main bundle loaded
 * (src/main/boot/session-host-prelaunch.ts), handed to the GUI's Host startup, which waits for it
 * instead of launching its own. The shim writes the record (`session-host-prelaunch-record.ts`);
 * this module, which reads paths through the platform services, is the GUI's side.
 */
import { platformPath } from '../platform/platform-services'
import {
  isSessionHostPrelaunch,
  type PrelaunchScope,
  SESSION_HOST_PRELAUNCH_KEY,
} from './session-host-prelaunch-record'

export {
  recordSessionHostPrelaunch,
  type SessionHostPrelaunch,
} from './session-host-prelaunch-record'

/**
 * Whether this process launched a Host from its boot shim that nothing has taken yet, for
 * `userDataRoot` when given.
 */
export function hasSessionHostPrelaunch(userDataRoot?: string, scope: PrelaunchScope = globalThis) {
  const prelaunch: unknown = Reflect.get(scope, SESSION_HOST_PRELAUNCH_KEY)
  if (!isSessionHostPrelaunch(prelaunch)) return false
  return userDataRoot === undefined || sameProfile(prelaunch.userDataRoot, userDataRoot)
}

function sameProfile(left: string, right: string) {
  const path = platformPath()
  return path.resolve(left) === path.resolve(right)
}

/**
 * The token of the launch claim the boot shim wrote for this profile's Host, without taking that
 * Host: a GUI that attached to another Host releases it (`host-launch-claim.ts`).
 */
export function sessionHostPrelaunchClaim(
  userDataRoot: string,
  scope: PrelaunchScope = globalThis,
) {
  const prelaunch: unknown = Reflect.get(scope, SESSION_HOST_PRELAUNCH_KEY)
  if (!isSessionHostPrelaunch(prelaunch)) return null
  return sameProfile(prelaunch.userDataRoot, userDataRoot) ? prelaunch.launchClaim : null
}

/**
 * Takes the boot shim's Host for `userDataRoot`, once: a later start (a Retry) launches as usual.
 * A Host launched for another profile, or one that already ended, is not returned.
 */
export function takeSessionHostPrelaunch(userDataRoot: string, scope: PrelaunchScope = globalThis) {
  const prelaunch: unknown = Reflect.get(scope, SESSION_HOST_PRELAUNCH_KEY)
  Reflect.deleteProperty(scope, SESSION_HOST_PRELAUNCH_KEY)
  if (!isSessionHostPrelaunch(prelaunch)) return null
  if (!sameProfile(prelaunch.userDataRoot, userDataRoot)) return null
  return prelaunch.hasEnded() ? null : prelaunch
}
