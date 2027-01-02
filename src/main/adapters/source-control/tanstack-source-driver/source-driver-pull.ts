import type {
  ChangeRequestMergeMethod,
  ChangeRequestState,
  SourceControlRepositoryIdentity,
  VcsChangeRequestFile,
} from '@shared/types/change-request'
import { CHANGE_REQUEST_MERGE_METHODS } from '@shared/types/change-request'
import {
  type ChangeRequestCheck,
  changeRequestChecksState,
  type ChangeRequestDetail,
  type ChangeRequestSummary,
} from '@shared/types/change-request-hosted'
import { httpsLink } from '../change-request-driver-support'
import type {
  SourceFiles,
  SourceMergeChecks,
  SourcePull,
  SourcePullRow,
} from './source-driver-schemas'

/*
 * Source's pull requests in the contract's shape. Source's list and detail say nothing of a
 * review decision, so it is `unknown`; a list row carries no mergeability or checks either.
 */

const PULL_REF = /^refs\/pull\/\d+\/head$/u
/** Files a detail lists; the Code tab reads the full list on its own. */
const MAX_DETAIL_FILES = 100

/** The request's page on the host. */
export function pullUrl(repository: SourceControlRepositoryIdentity, number: number) {
  return `https://${repository.host}/@${repository.owner}/${repository.repository}/pull/${number}`
}

/** The head branch's name: a synced request's head is `refs/pull/<n>/head`, its GitHub label says. */
export function headRefOf(row: Pick<SourcePullRow, 'head' | 'githubHeadLabel'>) {
  const label = row.githubHeadLabel ?? null
  if (!PULL_REF.test(row.head) || label === null) return row.head
  const colon = label.indexOf(':')
  return colon < 0 ? label : label.slice(colon + 1)
}

export function requestState(state: SourcePullRow['state'], draft: boolean) {
  const value: ChangeRequestState = state === 'open' && draft ? 'draft' : state
  return value
}

export function isoTime(time: number | null | undefined) {
  return time === null || time === undefined ? null : new Date(time).toISOString()
}

function mergeabilityOf(mergeable: boolean | null | undefined) {
  if (mergeable === true) return 'mergeable' as const
  return mergeable === false ? ('conflicting' as const) : ('unknown' as const)
}

/**
 * A list row: Source names no mergeability or checks here (so no checks counts), and the
 * host-wide search names no comment count, though a repository's list does.
 */
export function rowSummary(repository: SourceControlRepositoryIdentity, row: SourcePullRow) {
  const summary: ChangeRequestSummary = {
    repository,
    number: row.number,
    title: row.title,
    url: pullUrl(repository, row.number),
    baseRef: row.base,
    headRef: headRefOf(row),
    state: requestState(row.state, row.draft),
    headCommit: row.headSha ?? null,
    author: row.author,
    reviewDecision: 'unknown',
    mergeability: 'unknown',
    checksState: 'unknown',
    ...(row.comments === undefined ? {} : { commentCount: row.comments }),
    updatedAt: isoTime(row.updatedAt ?? row.createdAt),
    labels: row.labels.map((name) => ({ name })),
  }
  return summary
}

/** One request read in full, with its head's checks when they were read. */
export function pullSummary(
  repository: SourceControlRepositoryIdentity,
  pull: SourcePull,
  checks: readonly ChangeRequestCheck[] | null,
) {
  const summary: ChangeRequestSummary = {
    ...rowSummary(repository, pull),
    url: httpsLink(pull.htmlUrl) ?? pullUrl(repository, pull.number),
    headCommit: pull.headSha,
    mergeability: mergeabilityOf(pull.mergeable),
    checksState: checks === null ? 'unknown' : changeRequestChecksState(checks),
  }
  return summary
}

function autoMergeMethod(method: string | null | undefined) {
  return CHANGE_REQUEST_MERGE_METHODS.find((known) => known === method) ?? null
}

function filesOf(files: SourceFiles | null) {
  const listed: readonly VcsChangeRequestFile[] = (files?.files ?? [])
    .slice(0, MAX_DETAIL_FILES)
    .map((file) => ({
      path: file.path,
      additions: file.additions ?? 0,
      deletions: file.deletions ?? 0,
    }))
  return listed
}

function sumOf(files: SourceFiles | null, field: 'additions' | 'deletions') {
  if (files?.files === null || files?.files === undefined || files.truncated === true) return null
  return files.files.reduce((total, file) => total + (file[field] ?? 0), 0)
}

/**
 * The owner of a GitHub fork's head. Live (27 Dec 2026), a request synced from a fork keeps the
 * base as `headRepo` and has the fork's owner only in `githubHeadLabel`, `owner:branch`; a
 * same-repository request's label is the bare branch.
 */
function forkOwnerOf(repository: SourceControlRepositoryIdentity, pull: SourcePull) {
  const label = pull.githubHeadLabel ?? ''
  const colon = label.indexOf(':')
  const owner = colon > 0 ? label.slice(0, colon) : null
  return owner === null || owner.toLowerCase() === repository.owner.toLowerCase() ? null : owner
}

/** Whether the head is in another repository, and then its owner (`headRepo` is `owner/repo`). */
function headRepositoryFields(repository: SourceControlRepositoryIdentity, pull: SourcePull) {
  const headRepo = pull.headRepo ?? null
  const forkOwner = forkOwnerOf(repository, pull)
  if (forkOwner !== null) return { crossRepository: true, headOwner: forkOwner }
  if (headRepo === null) return {}
  const crossRepository =
    headRepo.toLowerCase() !== `${repository.owner}/${repository.repository}`.toLowerCase()
  const slash = headRepo.lastIndexOf('/')
  const owner = slash > 0 ? headRepo.slice(0, slash) : null
  return {
    crossRepository,
    ...(crossRepository && owner !== null ? { headOwner: owner } : {}),
  }
}

export interface SourceDetailReads {
  readonly pull: SourcePull
  readonly checks: readonly ChangeRequestCheck[] | null
  readonly mergeChecks: SourceMergeChecks | null
  readonly files: SourceFiles | null
}

const MERGE_METHODS: readonly ChangeRequestMergeMethod[] = ['merge', 'squash', 'rebase']

/**
 * Whether the request may merge now. An open or draft request names the methods even when the
 * merge is refused, as GitHub's and GitLab's drivers do, so the window shows a dimmed Merge with
 * the reason; a closed or merged request names none.
 */
function mergeAvailability(reads: SourceDetailReads, summary: ChangeRequestSummary) {
  const refusal = reads.mergeChecks?.refusal ?? null
  if (summary.state === 'closed' || summary.state === 'merged') {
    return { allowed: false, reason: `The pull request is ${summary.state}.`, methods: [] }
  }
  if (summary.state === 'draft') {
    return { allowed: false, reason: 'The pull request is a draft.', methods: MERGE_METHODS }
  }
  if (reads.mergeChecks === null || summary.headCommit === null) {
    return {
      allowed: false,
      reason: 'TanStack Source has not said whether it may merge.',
      methods: MERGE_METHODS,
    }
  }
  return reads.mergeChecks.mayMerge
    ? { allowed: true, reason: null, methods: MERGE_METHODS }
    : { allowed: false, reason: refusal, methods: MERGE_METHODS }
}

export function pullDetail(repository: SourceControlRepositoryIdentity, reads: SourceDetailReads) {
  const { pull, checks, mergeChecks, files } = reads
  const summary = pullSummary(repository, pull, checks)
  const upToDate = mergeChecks?.upToDate ?? null
  const detail: ChangeRequestDetail = {
    ...summary,
    reference: String(pull.number),
    body: pull.body === '' ? null : pull.body,
    changedFiles: pull.changedFiles ?? files?.files?.length ?? null,
    additions: sumOf(files, 'additions'),
    deletions: sumOf(files, 'deletions'),
    files: filesOf(files),
    checks: (checks ?? []).map((check) => ({
      name: check.name,
      status: check.status,
      url: check.url,
    })),
    commentsCount: null,
    reviewsCount: null,
    reviewThreadsCount: null,
    unresolvedReviewThreadsCount: null,
    merge: mergeAvailability(reads, summary),
    requestedReviewers: (pull.reviewRequests ?? []).map((login) => ({ login })),
    // Source answers null when auto-merge is off; a reply without the field says nothing.
    ...(pull.autoMerge === undefined
      ? {}
      : {
          autoMerge: {
            enabled: pull.autoMerge !== null,
            method: autoMergeMethod(pull.autoMerge?.method),
          },
        }),
    ...(upToDate === null ? {} : { behindBase: !upToDate }),
    baseCommit: pull.baseSha ?? null,
    ...headRepositoryFields(repository, pull),
  }
  return detail
}
