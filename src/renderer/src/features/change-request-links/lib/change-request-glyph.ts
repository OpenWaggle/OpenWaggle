import type { LinkedChangeRequestGlyph } from '@shared/types/linked-change-request'
import { getChangeRequestTerminology } from '@shared/utils/source-control-presentation'
import { GitMerge, GitPullRequest, GitPullRequestClosed, GitPullRequestDraft } from 'lucide-react'

/*
 * How a Linked change request looks on a sidebar row and in its hover card: the glyph and colour
 * of its state as GitHub draws them, its number as its provider writes it, and the words a screen
 * reader hears. Only the lazily loaded glyph and card import this, with its icons.
 */

/** A state's glyph, colour role and word. Null state: the Host has not read the request yet. */
export function changeRequestStatePresentation(state: LinkedChangeRequestGlyph['state']) {
  if (state === 'open') return { Icon: GitPullRequest, tone: 'text-success', word: 'Open' }
  if (state === 'draft') return { Icon: GitPullRequestDraft, tone: 'text-neutral', word: 'Draft' }
  if (state === 'merged') return { Icon: GitMerge, tone: 'text-review', word: 'Merged' }
  if (state === 'closed') {
    return { Icon: GitPullRequestClosed, tone: 'text-error-text', word: 'Closed' }
  }
  return { Icon: GitPullRequest, tone: 'text-text-tertiary', word: 'Not read yet' }
}

/** `#648`, or `!212` for a GitLab merge request; empty for a plain link with no number. */
export function changeRequestNumberLabel(
  request: Pick<LinkedChangeRequestGlyph, 'provider' | 'number'>,
) {
  if (request.number === null) return ''
  return `${request.provider === 'gitlab' ? '!' : '#'}${String(request.number)}`
}

/** "pull request" or "merge request", by the request's provider. */
export function changeRequestNoun(provider: LinkedChangeRequestGlyph['provider']) {
  return getChangeRequestTerminology(provider === 'gitlab' ? 'gitlab' : 'github').singular
}

/** The provider's site, named for "Open on …"; the URL's host for a plain link. */
export function changeRequestSiteName(request: Pick<LinkedChangeRequestGlyph, 'provider' | 'url'>) {
  if (request.provider === 'github') return 'GitHub'
  if (request.provider === 'gitlab') return 'GitLab'
  if (request.provider === 'tanstack-source') return 'TanStack Source'
  try {
    return new URL(request.url).host
  } catch {
    return 'the website'
  }
}

/** The glyph's mark: checks failed, or a reviewer asked for changes. */
export function changeRequestNeedsMark(request: LinkedChangeRequestGlyph) {
  return (request.failedChecks ?? 0) > 0 || request.reviewDecision === 'changes-requested'
}

function plural(count: number, one: string, many: string) {
  return `${String(count)} ${count === 1 ? one : many}`
}

/**
 * The glyph button's name: "Pull request #648, open, 2 checks failed, and 1 more linked". What
 * the mark and the colour say is in the words, so neither is colour alone.
 */
export function changeRequestGlyphLabel(main: LinkedChangeRequestGlyph, count: number) {
  const noun = changeRequestNoun(main.provider)
  const number = changeRequestNumberLabel(main)
  const parts = [
    `${noun.charAt(0).toUpperCase()}${noun.slice(1)}${number === '' ? '' : ` ${number}`}`,
    changeRequestStatePresentation(main.state).word.toLowerCase(),
  ]
  const failed = main.failedChecks ?? 0
  if (failed > 0) parts.push(`${plural(failed, 'check', 'checks')} failed`)
  if (main.reviewDecision === 'changes-requested') parts.push('changes requested')
  if (count > 1) parts.push(`and ${String(count - 1)} more linked`)
  return parts.join(', ')
}
