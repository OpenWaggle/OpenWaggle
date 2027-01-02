import type {
  ChangeRequestReviewDecision,
  ChangeRequestState,
  SourceControlProviderId,
} from '@shared/types/change-request'
import type {
  ChangeRequestChecksCounts,
  ChangeRequestChecksState,
} from '@shared/types/change-request-hosted'
import { getChangeRequestTerminology } from '@shared/utils/source-control-presentation'
import {
  CircleCheck,
  CircleDashed,
  CircleX,
  GitMerge,
  GitPullRequest,
  GitPullRequestClosed,
  GitPullRequestDraft,
  Loader,
} from 'lucide-react'

/*
 * How a list row says a request's state, checks and review, with the colour roles the Session's
 * glyph and the inspector use (open success, draft neutral, merged review, closed error). The
 * page's chunk takes no module of the Session Summary's chunk (`change-request-links/lib`), so the
 * few lines it needs are its own.
 */

const STATE = {
  open: { Icon: GitPullRequest, tone: 'text-success', word: 'Open' },
  draft: { Icon: GitPullRequestDraft, tone: 'text-neutral', word: 'Draft' },
  merged: { Icon: GitMerge, tone: 'text-review', word: 'Merged' },
  closed: { Icon: GitPullRequestClosed, tone: 'text-error-text', word: 'Closed' },
} as const satisfies Record<ChangeRequestState, unknown>

export function rowState(state: ChangeRequestState) {
  return STATE[state]
}

/** Checks as a row shows them; none when nothing reported or the host did not say. */
const CHECKS = {
  passing: { Icon: CircleCheck, tone: 'text-success', word: 'Checks pass' },
  failing: { Icon: CircleX, tone: 'text-error-text', word: 'Checks fail' },
  pending: { Icon: CircleDashed, tone: 'text-warning', word: 'Checks running' },
} as const satisfies Partial<Record<ChangeRequestChecksState, unknown>>

export function rowChecks(state: ChangeRequestChecksState) {
  return state === 'passing' || state === 'failing' || state === 'pending' ? CHECKS[state] : null
}

/** The review decision a row names; null when none was asked for or the host did not say. */
const REVIEW: Partial<Record<ChangeRequestReviewDecision, { tone: string; word: string }>> = {
  approved: { tone: 'text-success', word: 'Approved' },
  'changes-requested': { tone: 'text-error-text', word: 'Changes requested' },
  'review-required': { tone: 'text-text-tertiary', word: 'Review required' },
}

export function rowReview(decision: ChangeRequestReviewDecision) {
  return REVIEW[decision] ?? null
}

/** "pull request" or "merge request", from the row's provider. */
export function requestNoun(provider: SourceControlProviderId) {
  return getChangeRequestTerminology(provider).singular
}

/**
 * The mark of each provider but GitHub, the common case. TanStack Source's is its CLI's name:
 * "TS" reads as TypeScript next to a repository.
 */
const MARKS: Readonly<Record<SourceControlProviderId, { mark: string; name: string } | null>> = {
  github: null,
  gitlab: { mark: 'GL', name: 'GitLab' },
  'tanstack-source': { mark: 'SRC', name: 'TanStack Source' },
}

/** The provider a row names with a mark of its own: every one but GitHub. */
export function providerMark(provider: SourceControlProviderId) {
  return MARKS[provider]
}

/**
 * The mark and name of a synced request's copy (ADR 0109). GitHub has no mark on a row, its common
 * case, but the control that opens a GitHub copy names it all the same.
 */
export function copyMark(provider: SourceControlProviderId) {
  return provider === 'github' ? { mark: 'GH', name: 'GitHub' } : providerMark(provider)
}

const FULL_TIME = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' })

/** The row's update time: epoch milliseconds and the full time for its title; null when unknown. */
export function rowUpdatedAt(updatedAt: string | null) {
  const time = updatedAt === null ? Number.NaN : Date.parse(updatedAt)
  if (Number.isNaN(time)) return null
  return { time, iso: new Date(time).toISOString(), title: FULL_TIME.format(time) }
}

/**
 * The checks a row counts, as the design draws them: "N failed" while any failed, "running" while
 * any is pending, else "passed/total". Null without counts, so the row falls back to the checks
 * glyph: a host that gives no counts (GitLab, TanStack Source) says only how the checks stand.
 */
export function rowChecksCounts(counts: ChangeRequestChecksCounts | undefined) {
  if (counts === undefined || counts.total === 0) return null
  if (counts.failed > 0) {
    return {
      Icon: CircleX,
      tone: 'text-error-text',
      text: `${String(counts.failed)} failed`,
      word: `${String(counts.failed)} of ${String(counts.total)} checks failed`,
    }
  }
  if (counts.pending > 0) {
    return {
      Icon: Loader,
      tone: 'text-warning',
      text: 'running',
      word: `${String(counts.pending)} of ${String(counts.total)} checks running`,
    }
  }
  return {
    Icon: CircleCheck,
    tone: 'text-success',
    text: `${String(counts.passed)}/${String(counts.total)}`,
    word: `${String(counts.passed)} of ${String(counts.total)} checks passed`,
  }
}
