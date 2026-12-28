import type { LinkedChangeRequestSource } from '@shared/types/linked-change-request'
import { changeRequestNumberText } from '@shared/utils/source-control-presentation'
import type { LinkedChangeRequestView } from '@/queries/linked-change-request-view'

/*
 * The words and colour roles a Linked change request row shows (CONTEXT.md, Linked change
 * request). Pure, so the Summary row, the Linked items row and the watch toggle agree.
 */

export type LinkedChangeRequestGlyphKind =
  | 'open'
  | 'draft'
  | 'merged'
  | 'closed'
  | 'unread'
  | 'link'

export interface LinkedChangeRequestStatePresentation {
  readonly glyph: LinkedChangeRequestGlyphKind
  readonly label: string
  /** A text colour role (ADR 0021): GitHub's state colours, tertiary while nothing is known. */
  readonly tone: string
}

const STATES: Readonly<Record<LinkedChangeRequestGlyphKind, LinkedChangeRequestStatePresentation>> =
  {
    open: { glyph: 'open', label: 'Open', tone: 'text-success' },
    draft: { glyph: 'draft', label: 'Draft', tone: 'text-neutral' },
    merged: { glyph: 'merged', label: 'Merged', tone: 'text-review' },
    closed: { glyph: 'closed', label: 'Closed', tone: 'text-error-text' },
    unread: { glyph: 'unread', label: 'Not read yet', tone: 'text-text-tertiary' },
    link: { glyph: 'link', label: 'Link', tone: 'text-text-tertiary' },
  }

/** A request on a host OpenWaggle has no driver for: kept as a link, never read or watched. */
export function isPlainLink(request: LinkedChangeRequestView) {
  return request.provider === null
}

export function linkedChangeRequestState(request: LinkedChangeRequestView) {
  if (isPlainLink(request)) return STATES.link
  return STATES[request.state ?? 'unread']
}

/** Merged and closed requests have nothing left to watch; the Host refuses a watch on them. */
export function isFinished(request: LinkedChangeRequestView) {
  return request.state === 'merged' || request.state === 'closed'
}

/** `#648` (`!648` on GitLab), or the address without its scheme when the request has no number. */
export function linkedChangeRequestReference(request: LinkedChangeRequestView) {
  if (request.number !== null) return changeRequestNumberText(request.provider, request.number)
  return request.url.replace(/^https?:\/\//u, '').replace(/\/$/u, '')
}

export function linkedChangeRequestTitle(request: LinkedChangeRequestView) {
  if (request.title) return request.title
  if (request.repository !== null && request.number !== null) {
    return `${request.repository} ${changeRequestNumberText(request.provider, request.number)}`
  }
  return linkedChangeRequestReference(request)
}

const SOURCES: Readonly<Record<LinkedChangeRequestSource, string>> = {
  branch: 'Branch of this session',
  composer: 'Created in this session',
  'agent-tool': 'Linked by the agent',
  'shell-command': 'Created from the shell',
  person: 'Linked by you',
}

export function linkedChangeRequestSource(request: LinkedChangeRequestView) {
  return SOURCES[request.source]
}

export interface LinkedChangeRequestFact {
  readonly key: 'failed' | 'waiting' | 'pending' | 'passed' | 'review' | 'comments'
  /** The short form a narrow row shows. */
  readonly short: string
  /** The words a wide row and screen readers get. */
  readonly long: string
  readonly tone: string
  /** The hover text: the failed checks by name, or the long form. */
  readonly title: string
}

function plural(count: number, one: string, many: string) {
  return `${String(count)} ${count === 1 ? one : many}`
}

function checkFacts(request: LinkedChangeRequestView) {
  const { failed, pending, waiting, passed, failedNames } = request.checks
  const facts: LinkedChangeRequestFact[] = []
  if (failed > 0) {
    const long = plural(failed, 'check failed', 'checks failed')
    const names = failedNames.length > 0 ? `${long}: ${failedNames.join(', ')}` : long
    facts.push({
      key: 'failed',
      short: String(failed),
      long,
      tone: 'text-error-text',
      title: names,
    })
  }
  if (waiting > 0) {
    const long = `${plural(waiting, 'check', 'checks')} waiting for approval`
    facts.push({ key: 'waiting', short: String(waiting), long, tone: 'text-warning', title: long })
  }
  const running = pending - waiting
  if (running > 0) {
    const long = plural(running, 'check running', 'checks running')
    facts.push({ key: 'pending', short: String(pending), long, tone: 'text-warning', title: long })
  }
  if (passed > 0) {
    const long = plural(passed, 'check passed', 'checks passed')
    facts.push({ key: 'passed', short: String(passed), long, tone: 'text-success', title: long })
  }
  return facts
}

const REVIEWS = {
  approved: { text: 'Approved', tone: 'text-success' },
  'changes-requested': { text: 'Changes requested', tone: 'text-error-text' },
  'review-required': { text: 'Review required', tone: 'text-text-tertiary' },
} as const

/** Checks, review and unresolved comments, in that order; none for a request not read yet. */
export function linkedChangeRequestFacts(request: LinkedChangeRequestView) {
  const facts = checkFacts(request)
  const decision = request.reviewDecision
  if (
    decision === 'approved' ||
    decision === 'changes-requested' ||
    decision === 'review-required'
  ) {
    const review = REVIEWS[decision]
    facts.push({
      key: 'review',
      short: review.text,
      long: review.text,
      ...review,
      title: review.text,
    })
  }
  const comments = request.unresolvedCommentCount ?? 0
  if (comments > 0) {
    const long = plural(comments, 'unresolved comment', 'unresolved comments')
    facts.push({
      key: 'comments',
      short: String(comments),
      long,
      tone: 'text-text-tertiary',
      title: long,
    })
  }
  return facts
}

/** The row's accessible name: what it shows, in words, so a screen reader hears the same. */
export function linkedChangeRequestDescription(request: LinkedChangeRequestView) {
  const parts = [
    linkedChangeRequestTitle(request),
    linkedChangeRequestReference(request),
    linkedChangeRequestState(request).label,
    ...linkedChangeRequestFacts(request).map((fact) => fact.title),
  ]
  if (request.watched) parts.push('watched')
  return [...new Set(parts)].join(', ')
}

/** The toggle's tooltip and accessible name: what a click does, and what the watch does now. */
export function watchToggleText(request: LinkedChangeRequestView) {
  const reference = linkedChangeRequestReference(request)
  if (request.watch === null) {
    return {
      label: `Watch ${reference} until checks finish`,
      title: 'Watch until checks finish. The agent hears when they fail or pass.',
    }
  }
  const until =
    request.watch.until === 'checks'
      ? 'Watching until checks finish'
      : 'Watching until it merges or closes'
  return { label: `Stop watching ${reference}`, title: `${until}. Click to stop.` }
}
