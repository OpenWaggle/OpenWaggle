import type { ChangeRequestOutcome, ChangeRequestTarget } from '@shared/types/change-request-driver'
import type { SourcePull } from './source-driver-schemas'

/*
 * What the driver remembers of each request's screening (ADR 0109): whether its last read found it
 * held, for a minute, and a read of it still under way. Every read keyed by a pull's number asks
 * first, so a held request's commits, files, patches, activity and checks are not read, and the
 * sections of one page or tool read share one read of the pull rather than making one each.
 *
 * Each answer is the account's that read it: another account's "visible" says nothing of what this
 * one may see. A write forgets its request, every account's answer and the read under way, and its
 * own reads join none started before it, so its read-back cannot answer the state before the write.
 */

/** How long a request read as held or visible stays so without another read. */
const REMEMBERED_MS = 60_000
/** Requests remembered at once; the oldest is forgotten first. */
const MAX_REMEMBERED = 500

type PullRead = ChangeRequestOutcome<SourcePull>

/** One session's view of the memory: the account it reads as. */
export interface PullMemory {
  /** Runs `read`, or shares the one for the same request still under way. */
  readonly read: (target: ChangeRequestTarget, read: () => Promise<PullRead>) => Promise<PullRead>
  /** True when held, false when visible, null when not read in the last minute. */
  readonly held: (target: ChangeRequestTarget) => boolean | null
  readonly remember: (target: ChangeRequestTarget, held: boolean) => void
}

/** The driver's memory, shared by its sessions. */
export interface PullMemoryStore {
  /** The view of the account `who` reads as; a `write`'s view joins no read started before it. */
  readonly as: (who: string, write: boolean) => PullMemory
  /** Forgets the request: every account's answer, and the read under way. */
  readonly forget: (target: ChangeRequestTarget) => void
}

function requestKey(target: ChangeRequestTarget) {
  const { host, owner, repository } = target.repository
  return `${host}/${owner}/${repository}#${target.number}`.toLowerCase()
}

export function createPullMemory(now: () => number) {
  const pending = new Map<string, Promise<PullRead>>()
  const seen = new Map<string, { readonly held: boolean; readonly at: number }>()
  const keyOf = (who: string, target: ChangeRequestTarget) => `${who}\n${requestKey(target)}`
  const as = (who: string, write: boolean) => {
    const view: PullMemory = {
      read: (target, read) => {
        const key = keyOf(who, target)
        const under = write ? undefined : pending.get(key)
        if (under !== undefined) return under
        const started = read().finally(() => {
          if (pending.get(key) === started) pending.delete(key)
        })
        pending.set(key, started)
        return started
      },
      held: (target) => {
        const entry = seen.get(keyOf(who, target))
        return entry === undefined || now() - entry.at > REMEMBERED_MS ? null : entry.held
      },
      remember: (target, held) => {
        const key = keyOf(who, target)
        seen.delete(key)
        seen.set(key, { held, at: now() })
        const oldest = seen.keys().next()
        if (seen.size > MAX_REMEMBERED && oldest.done !== true) seen.delete(oldest.value)
      },
    }
    return view
  }
  const forget = (target: ChangeRequestTarget) => {
    const suffix = `\n${requestKey(target)}`
    for (const entries of [seen, pending]) {
      for (const key of [...entries.keys()].filter((entry) => entry.endsWith(suffix))) {
        entries.delete(key)
      }
    }
  }
  const store: PullMemoryStore = { as, forget }
  return store
}

/** A memory that remembers nothing, for a session no driver gave one. */
export const NO_PULL_MEMORY: PullMemory = {
  read: (_target, read) => read(),
  held: () => null,
  remember: () => undefined,
}
