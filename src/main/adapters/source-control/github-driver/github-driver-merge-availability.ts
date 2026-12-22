import type {
  ChangeRequestMergeAvailability,
  ChangeRequestMergeMethod,
  ChangeRequestReviewDecision,
  ChangeRequestState,
} from '@shared/types/change-request'
import type { ChangeRequestCheck } from '@shared/types/change-request-hosted'

/*
 * Whether a pull request can merge now, and if not, the one sentence that says why. GitHub's
 * `mergeStateStatus` decides it where the host gives it; an Enterprise Server that does not falls
 * back on mergeability and the review decision.
 */

const WRITE_PERMISSIONS = new Set(['ADMIN', 'MAINTAIN', 'WRITE'])

export interface GithubMergeInput {
  readonly state: ChangeRequestState
  readonly headCommit: string | null
  /** The viewer's role in the repository; null when GitHub did not say. */
  readonly viewerPermission: string | null
  readonly mergeable: string | null
  /** Null where the host does not give it (Enterprise Server). */
  readonly mergeStateStatus: string | null
  readonly reviewDecision: ChangeRequestReviewDecision
  readonly checks: readonly ChangeRequestCheck[]
  readonly methods: readonly ChangeRequestMergeMethod[]
}

export function canWrite(viewerPermission: string | null) {
  return viewerPermission !== null && WRITE_PERMISSIONS.has(viewerPermission)
}

/** Why branch protection blocks the merge, as far as the reviews and required checks tell. */
function blockedReason(input: GithubMergeInput) {
  if (input.reviewDecision === 'changes-requested') {
    return 'A reviewer requested changes. Resolve them before merging.'
  }
  if (input.reviewDecision === 'review-required') {
    return 'The pull request needs an approving review before it can merge.'
  }
  const required = input.checks.filter((check) => check.required === true)
  if (required.some((check) => check.status === 'failed' || check.status === 'cancelled')) {
    return 'A required check failed. Fix it before merging.'
  }
  if (required.some((check) => check.status === 'pending')) {
    return 'Required checks are still running.'
  }
  return 'Branch protection or repository rules block this merge.'
}

/** What the request's state or the viewer's role rules out, before GitHub's own verdict. */
function standingBlocker(input: GithubMergeInput) {
  if (input.state === 'draft') return 'Mark this pull request ready for review before merging.'
  if (input.state !== 'open') return 'Only an open pull request can be merged.'
  if (input.headCommit === null) return 'The head commit is unavailable. Refresh before merging.'
  if (input.viewerPermission !== null && !canWrite(input.viewerPermission)) {
    return 'This account cannot merge here: merging needs write access to the repository.'
  }
  if (input.methods.length === 0) return 'The repository allows no merge method.'
  return null
}

/** Enterprise Server without `mergeStateStatus`: only a review decision is known to block. */
function reviewBlocker(input: GithubMergeInput) {
  if (input.reviewDecision === 'approved' || input.reviewDecision === 'none') return null
  const reason = blockedReason(input)
  return reason.startsWith('Branch protection') ? null : reason
}

/** The first thing that stops the merge, or null. */
function mergeBlocker(input: GithubMergeInput) {
  const standing = standingBlocker(input)
  if (standing !== null) return standing
  const status = input.mergeStateStatus
  if (input.mergeable === 'CONFLICTING' || status === 'DIRTY') {
    return 'Resolve merge conflicts before merging.'
  }
  if (input.mergeable === 'UNKNOWN' || status === 'UNKNOWN') {
    return 'GitHub is still working out whether this pull request can merge. Refresh in a moment.'
  }
  if (status === 'BEHIND') {
    return 'The base branch requires this branch to be up to date. Update the branch before merging.'
  }
  if (status === 'BLOCKED') return blockedReason(input)
  return status === null ? reviewBlocker(input) : null
}

export function githubMergeAvailability(input: GithubMergeInput) {
  const reason = mergeBlocker(input)
  const availability: ChangeRequestMergeAvailability = {
    allowed: reason === null,
    reason,
    methods: input.methods,
  }
  return availability
}
