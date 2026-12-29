import type { IssueTrackerId } from '../types/issue-tracker'
import type { LinkedIssueIdentity, LinkedIssueTarget } from '../types/linked-issue'
import {
  decodedSegment,
  type GitHubHostTest,
  isKnownGitHubHost,
  webUrl,
} from './change-request-url'

/**
 * Host predicate deciding which tracker owns a hostname when the URL path shape alone is
 * ambiguous (e.g. `/owner/repo/issues/12` is shared by GitHub, TanStack Source and legacy GitLab).
 */
export type IssueHostTrackerTest = (host: string) => IssueTrackerId | null

/** Built-in public hosts whose tracker is known from their hostname alone. */
export const isKnownIssueHost: IssueHostTrackerTest = (host) => {
  const lower = host.toLowerCase()
  if (isKnownGitHubHost(lower)) return 'github'
  if (lower === 'gitlab.com') return 'gitlab'
  if (lower === 'source.tanstack.com') return 'tanstack-source'
  return null
}

/** Whether a tracker's owner/repository names are case-insensitive. */
export function foldsIssueNameCase(tracker: IssueTrackerId | null) {
  return tracker === 'github' || tracker === 'tanstack-source'
}

const TANSTACK_SOURCE_AT_ISSUE_PATH = /^\/@([^/]+)\/([^/]+)\/issues\/(\d+)(?:\/.*)?$/u
const GITLAB_DASH_ISSUE_PATH = /^\/((?:[^/]+\/)*[^/]+)\/([^/]+)\/-\/issues\/(\d+)(?:\/.*)?$/u
const GENERIC_ISSUE_PATH = /^\/([^/@][^/]*)\/([^/]+)\/issues\/(\d+)(?:\/.*)?$/u
const NESTED_GITLAB_ISSUE_PATH = /^\/((?:[^/]+\/)+[^/]+)\/([^/]+)\/issues\/(\d+)(?:\/.*)?$/u

function issueCanonicalPath(
  tracker: IssueTrackerId | null,
  rawOwner: string,
  rawRepository: string,
  number: number,
  hadAtPrefix: boolean,
  hadGitlabDash: boolean,
) {
  if (hadAtPrefix || tracker === 'tanstack-source') {
    return `/@${rawOwner}/${rawRepository}/issues/${number}`
  }
  if (hadGitlabDash || tracker === 'gitlab') {
    return `/${rawOwner}/${rawRepository}/-/issues/${number}`
  }
  return `/${rawOwner}/${rawRepository}/issues/${number}`
}

/** Build the canonical web URL for an issue on a built-in tracker. */
export function issueWebUrl(
  target: {
    readonly tracker: IssueTrackerId
    readonly host: string
    readonly owner: string
    readonly repository: string
  },
  number: number,
) {
  const path = issueCanonicalPath(
    target.tracker,
    target.owner,
    target.repository,
    number,
    target.tracker === 'tanstack-source',
    target.tracker === 'gitlab',
  )
  return `https://${target.host}${path}`
}

function resolveTracker(host: string, hostTest?: IssueHostTrackerTest | GitHubHostTest) {
  if (hostTest === undefined) return isKnownIssueHost(host)
  const answer = hostTest(host)
  if (typeof answer === 'boolean') {
    if (answer) return 'github'
    return isKnownIssueHost(host) === 'github' ? null : isKnownIssueHost(host)
  }
  return answer
}

/**
 * Parse an issue URL for GitHub (`/owner/repo/issues/123`), GitLab (`/group/.../repo/-/issues/123`
 * or `/owner/repo/issues/123` on a GitLab host), and TanStack Source (`/@owner/repo/issues/123` or
 * `/owner/repo/issues/123` on a TanStack Source host). Returns null if the URL is not an issue URL.
 */
export function parseIssueUrl(raw: string, hostTest?: IssueHostTrackerTest | GitHubHostTest) {
  const url = webUrl(raw)
  if (!url) return null
  const host = url.host.toLowerCase()

  const atMatch = TANSTACK_SOURCE_AT_ISSUE_PATH.exec(url.pathname)
  if (atMatch !== null) {
    return buildIdentity(url, host, atMatch, 'tanstack-source', true, false)
  }

  const gitlabDashMatch = GITLAB_DASH_ISSUE_PATH.exec(url.pathname)
  if (gitlabDashMatch !== null) {
    return buildIdentity(url, host, gitlabDashMatch, 'gitlab', false, true)
  }

  const genericMatch = GENERIC_ISSUE_PATH.exec(url.pathname)
  if (genericMatch !== null) {
    const tracker = resolveTracker(host, hostTest)
    return buildIdentity(url, host, genericMatch, tracker, false, false)
  }

  const nestedMatch = NESTED_GITLAB_ISSUE_PATH.exec(url.pathname)
  if (nestedMatch !== null) {
    const tracker = resolveTracker(host, hostTest)
    if (tracker === 'gitlab') {
      return buildIdentity(url, host, nestedMatch, 'gitlab', false, true)
    }
  }

  return null
}

function buildIdentity(
  url: URL,
  host: string,
  match: RegExpExecArray,
  tracker: IssueTrackerId | null,
  hadAtPrefix: boolean,
  hadGitlabDash: boolean,
) {
  const [, rawOwner, rawRepository, rawNumber] = match
  if (rawOwner === undefined || rawRepository === undefined || rawNumber === undefined) return null
  const owner = decodedSegment(rawOwner)
  const repository = decodedSegment(rawRepository)
  const number = Number(rawNumber)
  if (!owner || !repository || !Number.isSafeInteger(number) || number < 1) return null
  const path = issueCanonicalPath(
    tracker,
    rawOwner,
    rawRepository,
    number,
    hadAtPrefix,
    hadGitlabDash,
  )
  const identity: LinkedIssueIdentity = {
    tracker,
    host,
    owner,
    repository,
    number,
    url: `${url.protocol}//${host}${path}`,
  }
  return identity
}

/** True when `raw` matches a known issue URL path shape. */
export function isIssueUrl(raw: string, hostTest?: IssueHostTrackerTest | GitHubHostTest) {
  return parseIssueUrl(raw, hostTest) !== null
}

/** Canonical web address for an issue URL, or null when `raw` is not an issue URL. */
export function canonicalIssueUrl(raw: string, hostTest?: IssueHostTrackerTest | GitHubHostTest) {
  return parseIssueUrl(raw, hostTest)?.url ?? null
}

/**
 * Identity for any web URL: parsed issue when it matches a known issue path, or a plain link
 * (query and fragment stripped) for unknown hosts or shapes.
 */
export function linkedIssueIdentityFromUrl(
  raw: string,
  hostTest?: IssueHostTrackerTest | GitHubHostTest,
) {
  const parsed = parseIssueUrl(raw, hostTest)
  if (parsed) return parsed
  const url = webUrl(raw)
  if (!url) return null
  url.hash = ''
  url.search = ''
  const identity: LinkedIssueIdentity = {
    tracker: null,
    host: url.host.toLowerCase(),
    owner: null,
    repository: null,
    number: null,
    url: url.href.replace(/\/+$/u, ''),
  }
  return identity
}

/** Identity of a link target, always derived from its URL so key and URL cannot disagree. */
export function linkedIssueIdentityOf(
  target: LinkedIssueTarget,
  hostTest?: IssueHostTrackerTest | GitHubHostTest,
) {
  return linkedIssueIdentityFromUrl(target.url, hostTest)
}

function shapeOfIssueUrl(urlString: string) {
  const url = webUrl(urlString)
  if (!url) return null
  if (TANSTACK_SOURCE_AT_ISSUE_PATH.test(url.pathname)) return 'tanstack-source'
  if (GITLAB_DASH_ISSUE_PATH.test(url.pathname)) return 'gitlab'
  if (GENERIC_ISSUE_PATH.test(url.pathname)) return 'generic'
  if (NESTED_GITLAB_ISSUE_PATH.test(url.pathname)) return 'gitlab'
  return null
}

/**
 * Stable key one issue has across every Session linked to it.
 * GitHub and TanStack Source keys fold case; GitLab preserves case.
 */
export function linkedIssueKey(identity: LinkedIssueIdentity) {
  const { tracker, host, owner, repository, number } = identity
  const shape = shapeOfIssueUrl(identity.url)
  if (shape !== null && host !== null && owner !== null && repository !== null && number !== null) {
    const prefix = tracker ?? (shape === 'generic' ? 'issue' : shape)
    const key = `${prefix}:${host}/${owner}/${repository}#${number}`
    return foldsIssueNameCase(tracker) || shape === 'tanstack-source' || shape === 'generic'
      ? key.toLowerCase()
      : key
  }
  return `url:${identity.url}`
}
