import * as Effect from 'effect/Effect'
import * as Semaphore from 'effect/Semaphore'
import type { ExtensionPackageScope } from '../extensions/types'
import { scopeKey } from './extension-install-model'

/**
 * One change to an extension folder at a time (issue #671), so `.installs.json` records are never
 * lost. Only the steps that change files and records hold it; an npm or git fetch runs before,
 * outside it, so a slow download never blocks other installs. The lock is not reentrant.
 */
const scopeLocks = new Map<string, Semaphore.Semaphore>()

export function withScopeLock<A, E, R>(
  scope: ExtensionPackageScope,
  operation: Effect.Effect<A, E, R>,
) {
  return Effect.suspend(() => {
    const key = scopeKey(scope)
    let lock = scopeLocks.get(key)
    if (!lock) {
      lock = Semaphore.makeUnsafe(1)
      scopeLocks.set(key, lock)
    }
    // Files half placed and a record half written would leave a broken install, so this step
    // finishes even when the caller goes away.
    return lock.withPermits(1)(Effect.uninterruptible(operation))
  })
}
