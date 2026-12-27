import { decodeUnknownResult, Schema, type SchemaType } from '@shared/schema'
import type {
  ChangeRequestOutcome,
  ChangeRequestRepositoryTarget,
  ChangeRequestTarget,
} from '@shared/types/change-request-driver'
import type {
  ChangeRequestListState,
  ChangeRequestPage,
  ChangeRequestSummary,
  ChangeRequestViewer,
} from '@shared/types/change-request-hosted'
import * as Result from 'effect/Result'
import type { ChangeRequestListInput } from '../../../ports/change-request-driver'
import { parseJsonBody } from '../github-api/github-api-response'
import { driverFailure } from '../github-driver/github-driver-failure'
import { pageSize } from '../change-request-driver-support'
import { toChecks } from './source-driver-check-runs'
import { ok, pagedSchema, repoPath, type SourceSession } from './source-driver-context'
import { pullRequestNotFound } from './source-driver-failure'
import { headRefOf, pullDetail, pullSummary, rowSummary } from './source-driver-pull'
import {
  CheckRunsSchema,
  FilesSchema,
  isHeld,
  MergeChecksSchema,
  PullRowSchema,
  PullSchema,
  RepositorySchema,
  type SourcePullRow,
  UserSchema,
} from './source-driver-schemas'

/* The required reads, the repository's own reads and a branch's request. */

/** Pages of 100 a repository list reads at most to fill one page of its own. */
const MAX_LIST_PAGES = 5
const PULL_NOT_FOUND = /pull request/iu

const PullRowsSchema = pagedSchema(PullRowSchema)

export function pullPath(target: ChangeRequestTarget) {
  return `${repoPath(target.repository)}/pulls/${target.number}`
}

function heldPull(target: ChangeRequestTarget) {
  return driverFailure(
    'not-found',
    `TanStack Source holds pull request #${target.number} for a maintainer to review, so OpenWaggle does not read it. Review it on TanStack Source.`,
  )
}

/**
 * One request's metadata; a 404 that names the request answers `no-change-request`, and a request
 * screening holds is not read (`isHeld`). A read of the same request under way is shared, and
 * what it found is remembered for `visiblePull`.
 */
export async function readPull(session: SourceSession, target: ChangeRequestTarget) {
  const reply = await session.pulls.read(target, () =>
    session.json({
      path: pullPath(target),
      schema: PullSchema,
      refusal: (failure) =>
        failure.kind === 'not-found' && PULL_NOT_FOUND.test(failure.sourceSaid ?? '')
          ? pullRequestNotFound(target.repository, target.number)
          : null,
    }),
  )
  if (!reply.ok) return reply
  session.pulls.remember(target, isHeld(reply.value))
  return isHeld(reply.value) ? heldPull(target) : reply
}

/**
 * Null when the request may be read: it was read as visible in the last minute, or is now. Else
 * the failure that stops a read keyed by its number (commits, files, activity, checks).
 */
export async function visiblePull(session: SourceSession, target: ChangeRequestTarget) {
  const held = session.pulls.held(target)
  if (held === false) return null
  if (held === true) return heldPull(target)
  const pull = await readPull(session, target)
  return pull.ok ? null : pull
}

export async function readViewer(session: SourceSession) {
  const reply = await session.json({ path: '/user', schema: UserSchema })
  if (!reply.ok) return reply
  const name = reply.value.displayName ?? ''
  const viewer: ChangeRequestViewer = {
    login: reply.value.username,
    ...(name === '' ? {} : { name }),
  }
  return ok(viewer)
}

/** The head's checks, with the base branch's required ones marked; null when not read. */
async function readHeadChecks(session: SourceSession, target: ChangeRequestTarget, head: string) {
  const [runs, merge] = await Promise.all([
    session.json({
      path: `${repoPath(target.repository)}/check-runs`,
      query: { sha: head },
      schema: CheckRunsSchema,
    }),
    session.json({ path: `${pullPath(target)}/checks`, schema: MergeChecksSchema }),
  ])
  if (!runs.ok) return runs
  const mergeChecks = merge.ok ? merge.value : null
  const required = new Set((mergeChecks?.checks ?? []).map((check) => check.name))
  return ok({ checks: toChecks(runs.value, required), mergeChecks })
}

export async function readSummary(session: SourceSession, target: ChangeRequestTarget) {
  const pull = await readPull(session, target)
  if (!pull.ok) return pull
  const head = pull.value.headSha
  const checks = head === null ? null : await readHeadChecks(session, target, head)
  // The summary still answers when only its checks could not be read.
  const read = checks?.ok === true ? checks.value.checks : null
  return ok(pullSummary(target.repository, pull.value, read))
}

export async function readDetail(session: SourceSession, target: ChangeRequestTarget) {
  const pull = await readPull(session, target)
  if (!pull.ok) return pull
  const head = pull.value.headSha
  const [checks, files] = await Promise.all([
    head === null ? null : readHeadChecks(session, target, head),
    session.json({ path: `${pullPath(target)}/files`, schema: FilesSchema }),
  ])
  const headChecks = checks?.ok === true ? checks.value : null
  return ok(
    pullDetail(target.repository, {
      pull: pull.value,
      checks: headChecks?.checks ?? null,
      mergeChecks: headChecks?.mergeChecks ?? null,
      files: files.ok && files.value.available ? files.value : null,
    }),
  )
}

/** Source lists open or closed requests; closed ones include the merged. */
const LIST_QUERY_STATES: Readonly<Record<ChangeRequestListState, string>> = {
  open: 'open',
  closed: 'closed',
  merged: 'closed',
  all: 'all',
}

function keepsRow(state: ChangeRequestListState, row: SourcePullRow) {
  return state === 'all' || row.state === state
}

const LIST_CURSOR_VERSION = 1
/** Where a list stopped: Source's cursor of the page it was reading, and the rows taken from it. */
const ListCursorSchema = Schema.Struct({
  v: Schema.Literal(LIST_CURSOR_VERSION),
  page: Schema.NullOr(Schema.String),
  skip: Schema.Number,
})
type ListCursor = SchemaType<typeof ListCursorSchema>

function readListCursor(cursor: string | undefined) {
  if (cursor === undefined) return ok<ListCursor>({ v: LIST_CURSOR_VERSION, page: null, skip: 0 })
  const parsed = parseJsonBody(cursor)
  const decoded = parsed.ok ? decodeUnknownResult(ListCursorSchema, parsed.value) : null
  if (decoded === null || !Result.isSuccess(decoded)) {
    return driverFailure('invalid-target', 'The list cursor is not one this list gave out.')
  }
  return ok(decoded.success)
}

/**
 * Newest first, 100 rows a page from Source, which takes no page size. A list of merged or of
 * closed requests reads Source's closed ones and keeps those of its state, so filling one page
 * may read up to `MAX_LIST_PAGES` of Source's.
 */
export async function readRepositoryList(session: SourceSession, input: ChangeRequestListInput) {
  const start = readListCursor(input.cursor)
  if (!start.ok) return start
  const size = pageSize(input.limit)
  const { repository } = input.target
  const items: ChangeRequestSummary[] = []
  let page = start.value.page
  let skip = start.value.skip
  for (let read = 0; read < MAX_LIST_PAGES; read++) {
    const reply = await session.json({
      path: `${repoPath(repository)}/pulls`,
      query: { state: LIST_QUERY_STATES[input.state], ...(page === null ? {} : { cursor: page }) },
      schema: PullRowsSchema,
    })
    if (!reply.ok) return reply
    const rows = reply.value.items
    for (let index = skip; index < rows.length; index++) {
      const row = rows[index]
      if (row === undefined) continue
      if (items.length === size) {
        const cursor: ListCursor = { v: LIST_CURSOR_VERSION, page, skip: index }
        return ok<ChangeRequestPage>({ items, nextCursor: JSON.stringify(cursor) })
      }
      if (keepsRow(input.state, row) && !isHeld(row)) items.push(rowSummary(repository, row))
    }
    page = rows.length === 0 ? null : reply.value.next
    skip = 0
    if (page === null) return ok<ChangeRequestPage>({ items, nextCursor: null })
  }
  const cursor: ListCursor = { v: LIST_CURSOR_VERSION, page, skip: 0 }
  return ok<ChangeRequestPage>({ items, nextCursor: JSON.stringify(cursor) })
}

export async function readDefaultBranch(
  session: SourceSession,
  target: ChangeRequestRepositoryTarget,
) {
  const reply = await session.json({ path: repoPath(target.repository), schema: RepositorySchema })
  if (!reply.ok) return reply
  const branch = reply.value.defaultBranch
  if (branch === null || reply.value.empty === true) {
    return driverFailure('not-found', 'The repository has no default branch yet: it is empty.')
  }
  const outcome: ChangeRequestOutcome<string> = ok(branch)
  return outcome
}

/**
 * The request whose head is `ref`: the open one, else the newest of any state. Source matches
 * `?head=` against the branch, and a synced request's GitHub branch.
 */
export async function findForBranch(
  session: SourceSession,
  target: ChangeRequestRepositoryTarget,
  ref: string,
) {
  const reply = await session.json({
    path: `${repoPath(target.repository)}/pulls`,
    query: { state: 'all', head: ref },
    schema: PullRowsSchema,
  })
  if (!reply.ok) return reply
  // Only a row whose head is `ref` itself, whatever else the filter let through.
  const rows = reply.value.items.filter(
    (entry) => (entry.head === ref || headRefOf(entry) === ref) && !isHeld(entry),
  )
  const row = rows.find((entry) => entry.state === 'open') ?? rows[0]
  if (row === undefined) {
    return driverFailure('no-change-request', `No pull request has the branch ${ref} as its head.`)
  }
  const outcome: ChangeRequestOutcome<ChangeRequestSummary> = ok(rowSummary(target.repository, row))
  return outcome
}
