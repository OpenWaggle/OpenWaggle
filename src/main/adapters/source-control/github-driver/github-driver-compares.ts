import type { ChangeRequestOutcome } from '@shared/types/change-request-driver'
import type { SchemaType } from '@shared/schema'
import type { FileSchema } from './github-driver-files'

/*
 * The comparisons behind a pull request's diff at a commit (issue #702 story 43). The file list
 * and each file's patch come from one comparison, so the driver asks GitHub once per base and
 * head, and every read made while it is on its way waits for the same answer. A comparison of two
 * commit ids never changes and is kept until it is the oldest of `MAX_COMPARES`. One against a
 * name that moves (the request's base branch) is kept `MOVING_COMPARE_KEEP_MS`. A failure is not
 * kept. Each answer is the credential's that read it: its source and its account, as the image
 * cache keys them, so two tokens of one source with no known login do not share one.
 */

/** The most comparisons a driver keeps; the one used longest ago goes first. */
const MAX_COMPARES = 8
/** How long a comparison against a branch name is kept. */
const MOVING_COMPARE_KEEP_MS = 60_000

/** A full commit id: SHA-1 or SHA-256. */
const COMMIT_ID = /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/u

export type GithubComparedFile = SchemaType<typeof FileSchema>
type ComparedFiles = ChangeRequestOutcome<readonly GithubComparedFile[]>

/** What a comparison is of: whose read, where, and its two ends. */
export interface GithubCompareKey {
  /** Where the credential came from (gh, a saved token, the environment). */
  readonly source: string
  /** Null when the credential names no login. */
  readonly account: string | null
  readonly host: string
  readonly owner: string
  readonly repository: string
  readonly base: string
  readonly head: string
}

interface Entry {
  readonly answer: Promise<ComparedFiles>
  keptUntil: number
}

function keyText(key: GithubCompareKey) {
  const place = `${key.host}/${key.owner}/${key.repository}`.toLowerCase()
  return `${key.source}\n${key.account ?? ''}\n${place}\n${key.base}...${key.head}`
}

function keepMsOf(key: GithubCompareKey) {
  return COMMIT_ID.test(key.base) && COMMIT_ID.test(key.head)
    ? Number.POSITIVE_INFINITY
    : MOVING_COMPARE_KEEP_MS
}

export function createGithubCompares(now: () => number = Date.now) {
  const entries = new Map<string, Entry>()
  const forget = (text: string, entry: Entry) => {
    if (entries.get(text) === entry) entries.delete(text)
  }
  return {
    /** The comparison `key` names: kept, on its way, or read now with `read`. */
    files: (key: GithubCompareKey, read: () => Promise<ComparedFiles>) => {
      const text = keyText(key)
      const kept = entries.get(text)
      entries.delete(text)
      if (kept !== undefined && kept.keptUntil > now()) {
        // A Map keeps insertion order: setting it again makes it the newest.
        entries.set(text, kept)
        return kept.answer
      }
      const entry: Entry = { answer: read(), keptUntil: Number.POSITIVE_INFINITY }
      entries.set(text, entry)
      if (entries.size > MAX_COMPARES) {
        const oldest = entries.keys().next().value
        if (oldest !== undefined) entries.delete(oldest)
      }
      void entry.answer.then(
        (answer) => {
          if (!answer.ok) forget(text, entry)
          // The time it is kept counts from its answer, not from its question.
          else entry.keptUntil = now() + keepMsOf(key)
        },
        () => forget(text, entry),
      )
      return entry.answer
    },
  }
}

export type GithubCompares = ReturnType<typeof createGithubCompares>
