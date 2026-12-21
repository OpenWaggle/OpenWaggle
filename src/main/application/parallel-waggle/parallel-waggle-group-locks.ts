/**
 * The locks of the group service (ADR 0100): one per group, so a command, a Session event and the
 * Host's sweep never interleave on it, and one per `create-group` idempotency key, so two commands
 * with one key run one after the other and the second replays the first.
 */
import type { ParallelWaggleGroupId } from '@shared/types/brand'
import * as Effect from 'effect/Effect'
import * as Semaphore from 'effect/Semaphore'

export function makeGroupLocks() {
  const locks = new Map<ParallelWaggleGroupId, Semaphore.Semaphore>()
  const withGroup = <A>(groupId: ParallelWaggleGroupId, effect: Effect.Effect<A>) =>
    Effect.suspend(() => {
      let lock = locks.get(groupId)
      if (!lock) {
        lock = Semaphore.makeUnsafe(1)
        locks.set(groupId, lock)
      }
      // A command that has begun finishes even if its caller disconnects: it may have made Sessions.
      return lock.withPermits(1)(Effect.uninterruptible(effect))
    })

  /** Two `create-group` commands with one key run one after the other, so the second one replays. */
  const createKeys = new Map<string, { lock: Semaphore.Semaphore; users: number }>()
  const withCreateKey = <A>(key: string, effect: Effect.Effect<A>) =>
    Effect.suspend(() => {
      const entry = createKeys.get(key) ?? { lock: Semaphore.makeUnsafe(1), users: 0 }
      entry.users += 1
      createKeys.set(key, entry)
      return entry.lock
        .withPermits(1)(effect)
        .pipe(
          Effect.ensuring(
            Effect.sync(() => {
              entry.users -= 1
              if (entry.users === 0) createKeys.delete(key)
            }),
          ),
        )
    })
  return { withGroup, withCreateKey }
}
