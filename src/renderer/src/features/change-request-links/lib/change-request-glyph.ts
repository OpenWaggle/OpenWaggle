import type { LinkedChangeRequestGlyph } from '@shared/types/linked-change-request'
import {
  changeRequestNumberText,
  getChangeRequestTerminology,
} from '@shared/utils/source-control-presentation'
import {
  GitMerge,
  GitPullRequest,
  GitPullRequestClosed,
  GitPullRequestDraft,
  Link2,
} from 'lucide-react'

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

/**
 * A request on a host OpenWaggle has no driver for (`provider` null): kept as a link and never
 * read, so it has no state to wait for. It draws as the Summary's row draws it: the link glyph,
 * no state word.
 */
export function isPlainChangeRequestLink(request: Pick<LinkedChangeRequestGlyph, 'provider'>) {
  return request.provider === null
}

/** A request's glyph, colour role and word, by its state; a plain link has no word. */
export function changeRequestPresentation(
  request: Pick<LinkedChangeRequestGlyph, 'provider' | 'state'>,
) {
  if (isPlainChangeRequestLink(request)) {
    return { Icon: Link2, tone: 'text-text-tertiary', word: '' }
  }
  return changeRequestStatePresentation(request.state)
}

/** `#648`, or `!212` for a GitLab merge request; empty for a plain link with no number. */
export function changeRequestNumberLabel(
  request: Pick<LinkedChangeRequestGlyph, 'provider' | 'number'>,
) {
  return request.number === null ? '' : changeRequestNumberText(request.provider, request.number)
}

/** "pull request" or "merge request", by the request's provider. */
export function changeRequestNoun(provider: LinkedChangeRequestGlyph['provider']) {
  return getChangeRequestTerminology(provider === 'gitlab' ? 'gitlab' : 'github').singular
}

/** The hosts a provider's site name stands for; any other host is named by itself. */
const SITE_NAMES: Readonly<Record<string, string>> = {
  'gitlab.com': 'GitLab',
  'source.tanstack.com': 'TanStack Source',
}

/**
 * The provider's site, named for "Open on …": GitHub for a GitHub request (the Host decided its
 * host), GitLab and TanStack Source on their own hosts, and the URL's host anywhere else, since a
 * GitLab or TanStack Source path shape alone does not make a host theirs.
 */
export function changeRequestSiteName(request: Pick<LinkedChangeRequestGlyph, 'provider' | 'url'>) {
  if (request.provider === 'github') return 'GitHub'
  try {
    const { host } = new URL(request.url)
    return (request.provider === null ? undefined : SITE_NAMES[host]) ?? host
  } catch {
    return 'the website'
  }
}

/** Failed checks that still matter: a merged or closed request's are history, not work. */
export function changeRequestLiveFailedChecks(request: LinkedChangeRequestGlyph) {
  return request.state === 'merged' || request.state === 'closed' ? 0 : (request.failedChecks ?? 0)
}

/** The glyph's mark: a live request's checks failed, or a reviewer asked for changes. */
export function changeRequestNeedsMark(request: LinkedChangeRequestGlyph) {
  return (
    changeRequestLiveFailedChecks(request) > 0 || request.reviewDecision === 'changes-requested'
  )
}

function plural(count: number, one: string, many: string) {
  return `${String(count)} ${count === 1 ? one : many}`
}

/**
 * The glyph button's name: "Pull request #648, open, 2 checks failed, and 1 more linked", or "Link
 * to git.example.org" for a plain link. What the mark and the colour say is in the words, so
 * neither is colour alone.
 */
export function changeRequestGlyphLabel(main: LinkedChangeRequestGlyph, count: number) {
  const noun = changeRequestNoun(main.provider)
  const number = changeRequestNumberLabel(main)
  const parts = isPlainChangeRequestLink(main)
    ? [`Link to ${changeRequestSiteName(main)}`]
    : [
        `${noun.charAt(0).toUpperCase()}${noun.slice(1)}${number === '' ? '' : ` ${number}`}`,
        changeRequestStatePresentation(main.state).word.toLowerCase(),
      ]
  const failed = changeRequestLiveFailedChecks(main)
  if (failed > 0) parts.push(`${plural(failed, 'check', 'checks')} failed`)
  if (main.reviewDecision === 'changes-requested') parts.push('changes requested')
  if (count > 1) parts.push(`and ${String(count - 1)} more linked`)
  return parts.join(', ')
}
