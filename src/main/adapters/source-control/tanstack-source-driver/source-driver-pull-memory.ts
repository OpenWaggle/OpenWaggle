import type { ChangeRequestOutcome, ChangeRequestTarget } from '@shared/types/change-request-driver'
import type { SourcePull } from './source-driver-schemas'

/*
 * What the driver remembers of each request's screening (ADR 0109): whether its last read found it
 * held, for a minute, and a read of it still under way. Every read keyed by a pull's number asks
 * first, so a held request's commits, files, patches, activity and checks are not read, and the
 * sections of one page or tool read share one read of the pull rather than making one each.
 */

/** How long a request read as held or visible stays so without another read. */
const REMEMBERED_MS = 60_000
/** Requests remembered at once; the oldest is forgotten first. */
const MAX_REMEMBERED = 500

type PullRead = ChangeRequestOutcome<SourcePull>

export interface PullMemory {
  /** Runs `read`, or shares the one for the same request still under way. */
  readonly read: (target: ChangeRequestTarget, read: () => Promise<PullRead>) => Promise<PullRead>
  /** True when held, false when visible, null when not read in the last minute. */
  readonly held: (target: ChangeRequestTarget) => boolean | null
  readonly remember: (target: ChangeRequestTarget, held: boolean) => void
}

function keyOf(target: ChangeRequestTarget) {
  const { host, owner, repository } = target.repository
  return `${host}/${owner}/${repository}#${target.number}`.toLowerCase()
}

export function createPullMemory(now: () => number) {
  const pending = new Map<string, Promise<PullRead>>()
  const seen = new Map<string, { readonly held: boolean; readonly at: number }>()
  const memory: PullMemory = {
    read: (target, read) => {
      const key = keyOf(target)
      const under = pending.get(key)
      if (under !== undefined) return under
      const started = read().finally(() => pending.delete(key))
      pending.set(key, started)
      return started
    },
    held: (target) => {
      const entry = seen.get(keyOf(target))
      return entry === undefined || now() - entry.at > REMEMBERED_MS ? null : entry.held
    },
    remember: (target, held) => {
      const key = keyOf(target)
      seen.delete(key)
      seen.set(key, { held, at: now() })
      const oldest = seen.keys().next()
      if (seen.size > MAX_REMEMBERED && oldest.done !== true) seen.delete(oldest.value)
    },
  }
  return memory
}

/** A memory that remembers nothing, for a session no driver gave one. */
export const NO_PULL_MEMORY: PullMemory = {
  read: (_target, read) => read(),
  held: () => null,
  remember: () => undefined,
}
