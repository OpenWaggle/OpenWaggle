import type { SourceControlRepositoryIdentity } from '@shared/types/change-request'
import type { ChangeRequestSummary } from '@shared/types/change-request-hosted'
import { syncedRequestKey } from '@shared/utils/synced-change-requests'
import type { ChangeRequestService } from './change-request-service'
import { CHANGE_REQUEST_LIST_LIMIT } from './change-request-list-limit'

/*
 * The head commits of TanStack Source rows that may be a GitHub row's synced copy (ADR 0109).
 * Source's host-wide search names no head, and the synced-request rule compares heads, so while a
 * GitHub host is connected the Host reads the heads of an answer's open Source rows from their
 * repositories' open lists. The window pairs rows across views and pages, so a row is read whether
 * or not its GitHub twin is in the same answer. Each repository is read once, through the
 * service's cached list, at most `SYNCED_HEADS_PARALLEL` at a time and at most
 * `SYNCED_HEADS_REPOSITORY_LIMIT` per answer: rows of further repositories keep no head. The answer
 * waits `SYNCED_HEADS_WAIT_MS` at most and takes the heads read by then; a row still unread, or
 * whose read failed, keeps no head, and its copies stay two rows. A read that answers after the
 * wait fills the service's cache, which only a list read within its 10 s folds.
 */

/** How long a list waits for the heads on top of its own reads. */
export const SYNCED_HEADS_WAIT_MS = 3_000

/** Repository reads in flight at once. */
export const SYNCED_HEADS_PARALLEL = 4

/** Repositories read for one answer, in the order of their first row. */
export const SYNCED_HEADS_REPOSITORY_LIMIT = 10

/** A Source request on its host, whichever read named it. */
function copyKey(row: Pick<ChangeRequestSummary, 'repository' | 'number'>) {
  return `${row.repository.host.toLowerCase()} ${syncedRequestKey(row) ?? ''}`
}

/** One host's rows, as the list and the Sidebar's figure hold them. */
export interface HostRows {
  readonly provider: string
  readonly rows: readonly ChangeRequestSummary[]
}

/** Source repositories, by host and path, of open rows with no head, in the order of the rows. */
function repositoriesToRead(parts: readonly HostRows[]) {
  const repositories = new Map<string, SourceControlRepositoryIdentity>()
  for (const part of parts) {
    if (part.provider !== 'tanstack-source') continue
    for (const row of part.rows) {
      const open = row.state === 'open' || row.state === 'draft'
      if (row.headCommit !== null || !open) continue
      const { host, owner, repository } = row.repository
      repositories.set(`${host}/${owner}/${repository}`.toLowerCase(), row.repository)
    }
  }
  return [...repositories.values()].slice(0, SYNCED_HEADS_REPOSITORY_LIMIT)
}

async function openHeads(
  service: ChangeRequestService,
  repository: SourceControlRepositoryIdentity,
  fresh: boolean,
) {
  const page = await service.list(
    {
      target: { repository },
      state: 'open',
      // The open list's first page, the most the service reads: a request past it keeps no head.
      limit: CHANGE_REQUEST_LIST_LIMIT,
    },
    fresh ? { fresh: true } : {},
  )
  const heads: [string, string][] = []
  if (!page.ok) return heads
  for (const row of page.value.items) {
    if (row.headCommit !== null) heads.push([copyKey(row), row.headCommit])
  }
  return heads
}

/** Reads `repositories`, `SYNCED_HEADS_PARALLEL` at a time, into `known`; none starts once `ended`. */
async function readInTurns(
  service: ChangeRequestService,
  repositories: readonly SourceControlRepositoryIdentity[],
  known: Map<string, string>,
  ended: () => boolean,
  fresh: boolean,
) {
  const queue = [...repositories]
  async function reader() {
    for (let next = queue.shift(); next !== undefined && !ended(); next = queue.shift()) {
      for (const [key, head] of await openHeads(service, next, fresh)) known.set(key, head)
    }
  }
  const readers = Math.min(SYNCED_HEADS_PARALLEL, queue.length)
  await Promise.all(Array.from({ length: readers }, reader))
}

const NO_HEADS: ReadonlyMap<string, string> = new Map()

/**
 * Source rows' heads, read while `githubConnected` (a GitHub row could be their copy), with what
 * was read by the end of `waitMs`. Never rejects: a read that fails or throws leaves its rows'
 * heads unknown.
 */
export async function syncedHeads(
  service: ChangeRequestService,
  input: { readonly parts: readonly HostRows[]; readonly githubConnected: boolean },
  waitMs = SYNCED_HEADS_WAIT_MS,
  fresh = false,
) {
  const repositories = input.githubConnected ? repositoriesToRead(input.parts) : []
  if (repositories.length === 0) return NO_HEADS
  const known = new Map<string, string>()
  let ended = false
  let timer: ReturnType<typeof setTimeout> | undefined
  const late = new Promise<void>((resolve) => {
    timer = setTimeout(resolve, waitMs)
  })
  try {
    // The service turns a driver's throw into a failure, so a read never rejects here.
    await Promise.race([readInTurns(service, repositories, known, () => ended, fresh), late])
  } finally {
    ended = true
    clearTimeout(timer)
  }
  const heads: ReadonlyMap<string, string> = new Map(known)
  return heads
}

/** A row with the head `heads` knows for it, when the host gave none. */
export function withSyncedHead<T extends ChangeRequestSummary>(
  row: T,
  heads: ReadonlyMap<string, string>,
) {
  if (row.repository.provider !== 'tanstack-source') return row
  const head = row.headCommit ?? heads.get(copyKey(row)) ?? null
  return head === row.headCommit ? row : { ...row, headCommit: head }
}
