import type {
  LinkedChangeRequestIdentity,
  LinkedChangeRequestSnapshot,
} from '@shared/types/linked-change-request'
import * as Effect from 'effect/Effect'
import { createChangeRequestSnapshotFollower } from '../change-request-snapshot-follower'

export const URL = 'https://github.com/acme/app/pull/7'

/** A follower over a link table that links `linked` request URLs, writing at `clock.now`. */
export function followerLinking(linked: readonly string[]) {
  const clock = { now: 1_000 }
  const writes: { identity: LinkedChangeRequestIdentity; snapshot: LinkedChangeRequestSnapshot }[] =
    []
  const follower = createChangeRequestSnapshotFollower({
    write: (identity, snapshot) =>
      Effect.sync(() => {
        writes.push({ identity, snapshot })
        return linked.includes(identity.url) ? ['session-1'] : []
      }),
    now: () => clock.now,
  })
  const follow = (notice: Parameters<typeof follower.follow>[0]) =>
    Effect.runPromise(follower.follow(notice))
  const followLink = (identity: LinkedChangeRequestIdentity) =>
    Effect.runPromise(follower.followLink(identity))
  return { follow, followLink, writes, clock }
}
