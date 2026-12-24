import type {
  ChangeRequestLinkedSession,
  ChangeRequestLinkedSessions,
} from '@shared/types/change-request-linked-sessions'
import * as Effect from 'effect/Effect'
import * as SqlClient from 'effect/sql/SqlClient'
import { sessionsLinking } from '../adapters/sqlite-change-request-linking-sessions'
import { repositoryError } from '../adapters/sqlite-change-request-watch-rows'
import {
  type CheckoutBranchReader,
  isRequestHeadBranch,
  readCheckoutBranch,
} from './change-request-linked-session-branch'

/*
 * The Sessions that link each of the Pull requests page's rows (issue #702 story 37), and the
 * detail's "Open Session" and "Open in Changes" (story 33). One query for every key; a key no
 * Session links answers no Sessions. It loads with the pull request tools' module, so it reads the
 * Host's database itself.
 */

/** Git reads of the Sessions' folders in flight at once; each folder is read once per call. */
const BRANCH_READ_CONCURRENCY = 4

interface LinkingFolder {
  readonly checkoutPath: string | null
  readonly headRef: string | null
}

/** The branch of each folder a linking Session works in, for the links whose head is known. */
async function branchesOf(rows: readonly LinkingFolder[], readBranch: CheckoutBranchReader) {
  const folders = [
    ...new Set(
      rows.flatMap((row) =>
        row.checkoutPath === null || row.headRef === null ? [] : [row.checkoutPath],
      ),
    ),
  ]
  const branches = new Map<string, string | null>()
  // A few at a time, in batches: a main-bundle helper here would be one more module peer.
  for (let start = 0; start < folders.length; start += BRANCH_READ_CONCURRENCY) {
    const batch = folders.slice(start, start + BRANCH_READ_CONCURRENCY)
    const read = await Promise.all(batch.map(readBranch))
    for (const [index, folder] of batch.entries()) branches.set(folder, read[index] ?? null)
  }
  return branches
}

export function listChangeRequestLinkedSessions(
  keys: readonly string[],
  readBranch: CheckoutBranchReader = readCheckoutBranch,
) {
  return Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient
    const unique = [...new Set(keys)]
    const rows = yield* sessionsLinking(sql, unique).pipe(
      Effect.mapError(repositoryError('change-request-linking-sessions')),
    )
    const branches = yield* Effect.promise(() => branchesOf(rows, readBranch))
    const byKey = new Map<string, ChangeRequestLinkedSession[]>(unique.map((key) => [key, []]))
    for (const row of rows) {
      const branch = row.checkoutPath === null ? null : (branches.get(row.checkoutPath) ?? null)
      byKey.get(row.key)?.push({
        sessionId: row.sessionId,
        title: row.title,
        projectPath: row.projectPath,
        watching: row.watching,
        archived: row.archived,
        onRequestBranch: isRequestHeadBranch(branch, row),
      })
    }
    const answer: ChangeRequestLinkedSessions = {
      requests: [...byKey].map(([key, sessions]) => ({ key, sessions })),
    }
    return answer
  })
}
