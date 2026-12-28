import type { HiveSession } from '@/queries/session-hive-contract'

/** A change the person made that the Host has not answered, by Session id. */
type PendingChange = 'archive' | 'delete' | 'restore'

/** The Session as the person's pending changes make it: renamed, archived or restored. */
function withChanges(
  session: HiveSession,
  change: PendingChange | undefined,
  title: string | undefined,
) {
  if (change === undefined && title === undefined) return session
  const archived = change === undefined ? {} : { archived: change !== 'restore' }
  return {
    ...session,
    ...archived,
    ...(title === undefined ? {} : { title }),
  } satisfies HiveSession
}

/**
 * The Hive tree as the Host will have it once it answers the changes the person made from any
 * list: a deleted member is gone (with the Workers under it), an archived one is archived and a
 * restored one is not, and a renamed one has its new title. The Queen stays: a reader who deletes
 * it leaves the Session, and with it this Hive.
 */
export function withPendingHiveChanges(
  root: HiveSession | null,
  members: readonly HiveSession[],
  changes: ReadonlyMap<string, PendingChange>,
  titles: ReadonlyMap<string, { readonly title: string }>,
) {
  if (changes.size === 0 && titles.size === 0) return { root, members }
  const titleOf = (session: HiveSession) => titles.get(String(session.id))?.title
  const apply = (session: HiveSession) =>
    withChanges(session, changes.get(String(session.id)), titleOf(session))
  const rootChange = root === null ? undefined : changes.get(String(root.id))
  return {
    root:
      root === null
        ? null
        : withChanges(root, rootChange === 'delete' ? undefined : rootChange, titleOf(root)),
    members: members.filter((member) => changes.get(String(member.id)) !== 'delete').map(apply),
  }
}
