import { Schema } from '@shared/schema'
import type { ChangeRequestTarget } from '@shared/types/change-request-driver'
import type { ChangeRequestCommit, ChangeRequestCommits } from '@shared/types/change-request-hosted'
import { driverFailure } from '../github-driver/github-driver-failure'
import { MS_PER_SECOND } from '../github-api/github-api-status'
import { ok, pageNumberOf, type SourceSession } from './source-driver-context'
import { pullPath, visiblePull } from './source-driver-reads'

/*
 * A pull request's commits, oldest first. Source answers them in one reply, at most its newest
 * 250 with `commitsTruncated` when there are more; they are paged here, 100 a page. A commit
 * names its author by name and e-mail only, so `author` is null, and Source rolls up no checks
 * per commit, so each commit's checks are `unknown`.
 */

const COMMITS_PAGE = 100

const CommitsSchema = Schema.Struct({
  available: Schema.Boolean,
  unavailable: Schema.optionalKey(Schema.NullOr(Schema.String)),
  commitsTruncated: Schema.NullOr(Schema.Boolean),
  commits: Schema.NullOr(
    Schema.Array(
      Schema.Struct({
        sha: Schema.String,
        title: Schema.String,
        author: Schema.NullOr(
          Schema.Struct({
            name: Schema.optionalKey(Schema.NullOr(Schema.String)),
            /** Seconds since the epoch, as Git keeps them. */
            timestamp: Schema.optionalKey(Schema.NullOr(Schema.Number)),
          }),
        ),
      }),
    ),
  ),
})

export async function readCommits(
  session: SourceSession,
  target: ChangeRequestTarget,
  cursor: string | null,
) {
  const page = pageNumberOf(cursor)
  if (page === null) {
    return driverFailure('invalid-target', 'The commit list cursor is not one this list gave out.')
  }
  const stopped = await visiblePull(session, target)
  if (stopped !== null) return stopped
  const reply = await session.json({ path: `${pullPath(target)}/commits`, schema: CommitsSchema })
  if (!reply.ok) return reply
  const { available, commits, commitsTruncated } = reply.value
  if (!available || commits === null) {
    return driverFailure(
      'unknown',
      'TanStack Source has no commit list of this pull request right now.',
    )
  }
  const start = page * COMMITS_PAGE
  const listed = commits.slice(start, start + COMMITS_PAGE).map((commit) => {
    const time = commit.author?.timestamp ?? null
    const value: ChangeRequestCommit = {
      oid: commit.sha,
      headline: commit.title,
      authorName: commit.author?.name ?? null,
      author: null,
      authoredAt: time === null ? null : new Date(time * MS_PER_SECOND).toISOString(),
      checksState: 'unknown',
    }
    return value
  })
  const value: ChangeRequestCommits = {
    commits: listed,
    nextCursor: start + COMMITS_PAGE < commits.length ? String(page + 1) : null,
    // Past Source's 250 the count is not known.
    totalCount: commitsTruncated === true ? null : commits.length,
  }
  return ok(value)
}
