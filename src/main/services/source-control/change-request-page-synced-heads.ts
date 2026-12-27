import type { SourceControlRepositoryIdentity } from '@shared/types/change-request'
import type { ChangeRequestSummary } from '@shared/types/change-request-hosted'
import { syncedRequestKey } from '@shared/utils/synced-change-requests'
import type { ChangeRequestService } from './change-request-service'

/*
 * The head commits of TanStack Source rows that may be a GitHub row's synced copy (ADR 0109).
 * Source's host-wide search names no head, and the synced-request rule compares heads, so the
 * Host reads the head from the repository's open list: once per repository, and only for a
 * repository where a GitHub row of the same answer has the same path and number. A repository
 * with no possible pair costs no read. A read that fails, or does not answer in
 * `SYNCED_HEADS_WAIT_MS`, leaves the heads unknown: the two copies then stay two rows. A late
 * answer still fills the service's cache, so the next list read folds them.
 */

/** How long a list waits for the heads on top of its own reads. */
export const SYNCED_HEADS_WAIT_MS = 3_000

/** The open list's first page: a request past it keeps no head. */
const SYNCED_HEADS_LIST_LIMIT = 100

/** A Source request on its host, whichever read named it. */
function copyKey(row: Pick<ChangeRequestSummary, 'repository' | 'number'>) {
  return `${row.repository.host.toLowerCase()} ${syncedRequestKey(row) ?? ''}`
}

/** One host's rows, as the list and the Sidebar's figure hold them. */
export interface HostRows {
  readonly provider: string
  readonly rows: readonly ChangeRequestSummary[]
}

/** Source repositories, by host and path, with rows that have no head and a GitHub twin. */
function repositoriesToRead(parts: readonly HostRows[]) {
  const githubKeys = new Set(
    parts
      .filter((part) => part.provider === 'github')
      .flatMap((part) => part.rows.map(syncedRequestKey)),
  )
  const repositories = new Map<string, SourceControlRepositoryIdentity>()
  for (const part of parts) {
    if (part.provider !== 'tanstack-source') continue
    for (const row of part.rows) {
      const open = row.state === 'open' || row.state === 'draft'
      if (row.headCommit !== null || !open || !githubKeys.has(syncedRequestKey(row))) continue
      const { host, owner, repository } = row.repository
      repositories.set(`${host}/${owner}/${repository}`.toLowerCase(), row.repository)
    }
  }
  return [...repositories.values()]
}

async function openHeads(
  service: ChangeRequestService,
  repository: SourceControlRepositoryIdentity,
) {
  const page = await service
    .list({ target: { repository }, state: 'open', limit: SYNCED_HEADS_LIST_LIMIT })
    .catch(() => null)
  const heads: [string, string][] = []
  if (page === null || !page.ok) return heads
  for (const row of page.value.items) {
    if (row.headCommit !== null) heads.push([copyKey(row), row.headCommit])
  }
  return heads
}

async function withinWait<T>(work: Promise<T>, fallback: T, waitMs: number) {
  let timer: ReturnType<typeof setTimeout> | undefined
  const late = new Promise<T>((resolve) => {
    timer = setTimeout(() => resolve(fallback), waitMs)
  })
  try {
    return await Promise.race([work, late])
  } finally {
    clearTimeout(timer)
  }
}

/** Source rows' heads, where the rows give a reason to read them. Never rejects. */
export async function syncedHeads(
  service: ChangeRequestService,
  parts: readonly HostRows[],
  waitMs = SYNCED_HEADS_WAIT_MS,
) {
  const repositories = repositoriesToRead(parts)
  const none: ReadonlyMap<string, string> = new Map()
  if (repositories.length === 0) return none
  const read = Promise.all(repositories.map((repository) => openHeads(service, repository))).then(
    (heads) => {
      const known: ReadonlyMap<string, string> = new Map(heads.flat())
      return known
    },
  )
  return withinWait(read, none, waitMs)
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
