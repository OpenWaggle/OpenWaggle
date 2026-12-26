import type { SourceControlRepositoryIdentity } from '@shared/types/change-request'
import type { ChangeRequestFailure } from '@shared/types/change-request-driver'
import { driverFailure } from './github-driver/github-driver-failure'

/*
 * Small checks the REST drivers share (GitHub's and TanStack Source's), in a module of their own
 * so that a driver importing them takes no other driver's code into its lazy module.
 */

const MAX_PAGE_SIZE = 100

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
