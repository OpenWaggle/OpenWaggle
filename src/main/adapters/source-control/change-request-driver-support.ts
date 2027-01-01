import type { SourceControlRepositoryIdentity } from '@shared/types/change-request'
import type { ChangeRequestFailure, ChangeRequestValue } from '@shared/types/change-request-driver'
import type { ChangeRequestSummary } from '@shared/types/change-request-hosted'
import type { RepositoryOwnerKind } from '@shared/types/repository-publish'
/*
 * Small checks the drivers share (GitHub's, GitLab's and TanStack Source's), in a module that
 * imports no driver's code, so that a driver importing them takes no other driver's code into its
 * lazy module.
 */

/** A contract failure with the driver's sentence. */
export function driverFailure(
  code: ChangeRequestFailure['code'],
  message: string,
  extra: Pick<ChangeRequestFailure, 'attention' | 'retryAt'> = {},
) {
  const failure: ChangeRequestFailure = { ok: false, code, message, ...extra }
  return failure
}

const MAX_PAGE_SIZE = 100

/**
 * A link a host gave, or null when it is not `https:`. The window hands a link it opens to the
 * operating system, so a `file:`, `javascript:` or app scheme a check or a comment named must not
 * reach it.
 */
export function httpsLink(url: string | null | undefined) {
  if (url === null || url === undefined || !URL.canParse(url)) return null
  return new URL(url).protocol === 'https:' ? url : null
}

/** A host's words for a create refused because the head's request is open already. */
const ALREADY_OPEN = /\balready (?:exists|open)\b/iu

/**
 * Whether a failed create may have left a request open for its head: an answer lost on the way
 * (`unknown`), or a refusal whose words say one exists. Any other refusal (an empty title, a
 * protected base) opened nothing, and is answered as it is.
 */
export function createMayHaveOpened(failure: ChangeRequestFailure) {
  return (
    failure.code === 'unknown' ||
    (failure.code === 'rejected' && ALREADY_OPEN.test(failure.message))
  )
}

/**
 * The open request a failed create found for its head and base, with a notice that says it was
 * open already, so a caller does not report that this create opened it. After a lost answer it may
 * be the one the create opened; the notice and `foundAfter` say that too. `sign` is the host's
 * (`!` on GitLab).
 */
export function alreadyOpen(
  found: ChangeRequestValue<ChangeRequestSummary>,
  failure: ChangeRequestFailure,
  sign = '#',
) {
  const number = `${sign}${found.value.number}`
  const lost = failure.code === 'unknown'
  const notice = lost
    ? `The answer to the create was lost, and ${number} is open for this branch, already or from this create.`
    : `${number} was already open for this branch, so no new one was opened.`
  const answer: ChangeRequestValue<ChangeRequestSummary> = {
    ...found,
    notice,
    foundAfter: lost ? 'lost-answer' : 'refusal',
  }
  return answer
}

/** A page size the APIs accept: at least 1 and at most 100. */
export function pageSize(limit: number) {
  return Math.min(Math.max(1, Math.floor(limit)), MAX_PAGE_SIZE)
}

/** Failures that concern the account, not one check: they fail the whole call. */
export const ACCOUNT_FAILURES: ReadonlySet<ChangeRequestFailure['code']> = new Set([
  'not-authenticated',
  'rate-limited',
  'cancelled',
])

/**
 * Why `value` cannot be one segment of a REST path, or null when it can. `encodeURIComponent`
 * leaves `.` and `..` alone and a URL collapses them, so a name like `..` would reach another
 * endpoint; an empty segment changes the path the same way.
 */
function invalidSegment(value: string) {
  return value === '' || value === '.' || value === '..'
}

/** A `rejected` failure for a caller-supplied name that cannot go into a request path. */
function invalidName(what: string, value: string) {
  return driverFailure(
    'rejected',
    `${JSON.stringify(value)} is not a valid ${what} name, so OpenWaggle did not send the request.`,
  )
}

/** The failure for a name that cannot be one path segment, or null when it can. */
export function invalidSegmentName(what: string, value: string) {
  return invalidSegment(value) ? invalidName(what, value) : null
}

/** The failure for a `/`-separated file path with an empty, `.` or `..` part, or null. */
export function invalidFilePath(path: string) {
  return path.split('/').some(invalidSegment) ? invalidName('file', path) : null
}

/** The failure for an owner or repository name that cannot be a path segment, or null. */
export function invalidRepositoryName(repository: SourceControlRepositoryIdentity) {
  return (
    invalidSegmentName('repository owner', repository.owner) ??
    invalidSegmentName('repository', repository.repository)
  )
}

/**
 * A refusal of an owner kind the provider does not have, which a driver would otherwise send as
 * personal. The caller names its provider and the kinds it has: this module takes no shared table.
 */
export function invalidOwnerKind(
  providerName: string,
  allowed: readonly RepositoryOwnerKind[],
  kind: RepositoryOwnerKind,
) {
  return allowed.includes(kind)
    ? null
    : driverFailure(
        'invalid-target',
        `${providerName} has no ${kind} owners to create a repository under.`,
      )
}
