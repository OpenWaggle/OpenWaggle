import { bump } from './state'

/** The lazy module's own code, which adds to the count through the module it imports. */
export function bumpTwice() {
  bump()
  return bump()
}
