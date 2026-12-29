import type {
  ChangeRequestActivity,
  ChangeRequestComment,
  ChangeRequestReviewThread,
} from '@shared/types/change-request-conversation'
import type {
  ChangeRequestChecks,
  ChangeRequestDetail,
  ChangeRequestSummary,
} from '@shared/types/change-request-hosted'
import { clipped, fitted } from './pull-request-tool-result'

/*
 * Compact views of what the change-request service reads, for the model: the fields an agent acts
 * on, long text cut, lists cut to their section's share with a note saying how to see the rest.
 */

const BODY_CHARACTERS = 4_000
const COMMENT_CHARACTERS = 2_000
const THREAD_COMMENT_CHARACTERS = 1_000

/** One row of a list. */
export function summaryRow(summary: ChangeRequestSummary, withRepository: boolean) {
  return {
    number: summary.number,
    ...(withRepository
      ? { repository: `${summary.repository.owner}/${summary.repository.repository}` }
      : {}),
    title: summary.title,
    state: summary.state,
    author: summary.author,
    headRef: summary.headRef,
    baseRef: summary.baseRef,
    checks: summary.checksState,
    review: summary.reviewDecision,
    updatedAt: summary.updatedAt,
    url: summary.url,
  }
}

/** The summary section: what to decide on, the head commit to pin writes to, the description. */
export function summarySection(detail: ChangeRequestDetail, account: string | undefined) {
  return {
    number: detail.number,
    title: detail.title,
    url: detail.url,
    state: detail.state,
    author: detail.author,
    baseRef: detail.baseRef,
    headRef: detail.headRef,
    headCommit: detail.headCommit,
    reviewDecision: detail.reviewDecision,
    mergeability: detail.mergeability,
    checks: detail.checksState,
    merge: detail.merge,
    ...(detail.autoMerge === undefined ? {} : { autoMerge: detail.autoMerge }),
    ...(detail.behindBase === undefined ? {} : { behindBase: detail.behindBase }),
    labels: detail.labels?.map((label) => label.name) ?? [],
    requestedReviewers: detail.requestedReviewers?.map((reviewer) => reviewer.login) ?? [],
    changedFiles: detail.changedFiles,
    additions: detail.additions,
    deletions: detail.deletions,
    comments: detail.commentsCount,
    unresolvedThreads: detail.unresolvedReviewThreadsCount,
    updatedAt: detail.updatedAt,
    body: detail.body === null ? null : clipped(detail.body, BODY_CHARACTERS),
    ...(account === undefined ? {} : { account }),
  }
}

function comment(entry: ChangeRequestComment, characters: number) {
  return {
    id: entry.id,
    ...(entry.kind === 'comment' ? {} : { kind: entry.kind }),
    author: entry.author?.login ?? null,
    createdAt: entry.createdAt,
    ...(entry.reviewVerdict === undefined ? {} : { verdict: entry.reviewVerdict }),
    body: clipped(entry.body, characters),
  }
}

/** The newest comments that fit, oldest first. */
export function conversationSection(activity: ChangeRequestActivity, budget: number) {
  const newestFirst = activity.conversation
    .map((entry) => comment(entry, COMMENT_CHARACTERS))
    .toReversed()
  const { kept, omitted } = fitted(newestFirst, budget)
  return {
    comments: kept.toReversed(),
    ...(omitted > 0 || activity.truncated
      ? {
          cut: `${omitted > 0 ? `${String(omitted)} older comments left out. ` : ''}${activity.truncated ? 'The host holds more than was read. ' : ''}Read conversation alone for more room, or open the url.`,
        }
      : {}),
  }
}

function thread(entry: ChangeRequestReviewThread) {
  const place = { id: entry.id, path: entry.path, line: entry.line, side: entry.side }
  if (entry.resolved) {
    return { ...place, resolved: true, outdated: entry.outdated, comments: entry.comments.length }
  }
  return {
    ...place,
    resolved: false,
    outdated: entry.outdated,
    ...(entry.viewerCanReply === false ? { canReply: false } : {}),
    ...(entry.viewerCanResolve === false ? { canResolve: false } : {}),
    comments: entry.comments.map((each) => comment(each, THREAD_COMMENT_CHARACTERS)),
    ...(entry.truncated === true ? { moreComments: true } : {}),
  }
}

/** Unresolved threads first, with their comments; resolved ones by place only. */
export function threadsSection(activity: ChangeRequestActivity, budget: number) {
  const ordered = [
    ...activity.reviewThreads.filter((entry) => !entry.resolved),
    ...activity.reviewThreads.filter((entry) => entry.resolved),
  ].map(thread)
  const { kept, omitted } = fitted(ordered, budget)
  return {
    threads: kept,
    ...(omitted > 0
      ? { cut: `${String(omitted)} threads left out. Read threads alone for more room.` }
      : {}),
  }
}

/**
 * What the model must know of checks that wait on a person: only a person on the host approves
 * them, so the agent says so and waits. It has no tool that approves, and must not look for one.
 */
function waitingNote(checks: ChangeRequestChecks) {
  const approvals = checks.checks.filter((check) => check.waitingOn?.kind === 'workflow-approval')
  const reviews = checks.checks.filter((check) => check.waitingOn?.kind === 'environment-review')
  if (approvals.length === 0 && reviews.length === 0) return {}
  const parts = [
    ...(approvals.length > 0
      ? [
          `${String(approvals.length)} workflow ${approvals.length === 1 ? 'run waits' : 'runs wait'} for a maintainer to approve ${approvals.length === 1 ? 'it' : 'them'} before ${approvals.length === 1 ? 'it runs' : 'they run'}.`,
        ]
      : []),
    ...(reviews.length > 0
      ? [
          `${String(reviews.length)} ${reviews.length === 1 ? 'job waits' : 'jobs wait'} for a reviewer of ${reviews.length === 1 ? 'its' : 'their'} deployment environment.`,
        ]
      : []),
    'Only a person approves these on the host. Tell the person which ones wait. Do not try to approve them, re-run them or push to get past them.',
  ]
  return { waitingForPerson: parts.join(' ') }
}

/** Failed checks first; a check that waits on a person says on what. */
export function checksSection(checks: ChangeRequestChecks, budget: number) {
  const failedFirst = [
    ...checks.checks.filter((check) => check.status === 'failed' || check.status === 'cancelled'),
    ...checks.checks.filter((check) => check.status !== 'failed' && check.status !== 'cancelled'),
  ].map((check) => ({
    id: check.id,
    name: check.name,
    status: check.status,
    ...(check.waitingOn === undefined ? {} : { waitingOn: check.waitingOn }),
    ...(check.required === undefined ? {} : { required: check.required }),
    ...(check.description === undefined ? {} : { description: check.description }),
    url: check.url,
  }))
  const { kept, omitted } = fitted(failedFirst, budget)
  return {
    headCommit: checks.headCommit,
    state: checks.state,
    ...waitingNote(checks),
    checks: kept,
    ...(omitted > 0 || checks.truncated === true
      ? {
          cut: `${omitted > 0 ? `${String(omitted)} checks left out. ` : ''}${checks.truncated === true ? 'The host holds more checks than were read.' : ''}`.trim(),
        }
      : {}),
  }
}
