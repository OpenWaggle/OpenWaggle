import { match } from '@openwaggle/ts-match'
import type {
  IssueState,
  IssueStateReason,
  IssueSummary,
  IssueTrackerId,
} from '@shared/types/issue-tracker'
import { linkedIssueIdentityFromUrl, linkedIssueKey } from '@shared/utils/issue-url'
import { CheckCircle2, CircleDot, CircleSlash, type LucideIcon } from 'lucide-react'

const HEX_COLOR = /^[0-9a-f]{6}$/iu
const CUSTOM_TRACKER_MARK_LENGTH = 2

export interface IssueStateVisual {
  readonly label: string
  readonly badgeTone: string
  readonly iconTone: string
  readonly Icon: LucideIcon
}

/** Visual treatment for an issue state using design tokens only (ADR 0105). */
export function issueStateVisual(state: IssueState, reason: IssueStateReason) {
  if (state === 'open') {
    const visual: IssueStateVisual = {
      label: 'Open',
      badgeTone: 'border-success/40 text-success',
      iconTone: 'text-success',
      Icon: CircleDot,
    }
    return visual
  }
  if (reason === 'not-planned') {
    const visual: IssueStateVisual = {
      label: 'Not planned',
      badgeTone: 'border-border-light text-neutral',
      iconTone: 'text-neutral',
      Icon: CircleSlash,
    }
    return visual
  }
  const visual: IssueStateVisual = {
    label: 'Closed',
    badgeTone: 'border-review/40 text-review',
    iconTone: 'text-review',
    Icon: CheckCircle2,
  }
  return visual
}

export function issueNumberText(number: number) {
  return `#${String(number)}`
}

export interface TrackerMark {
  readonly mark: string
  readonly name: string
}

/** The quiet badge each row carries for its host, as the design draws it (GH, GL, SRC). */
export function trackerMark(tracker: IssueTrackerId) {
  return match(tracker)
    .returnType<TrackerMark | null>()
    .with('github', () => ({ mark: 'GH', name: 'GitHub' }))
    .with('gitlab', () => ({ mark: 'GL', name: 'GitLab' }))
    .with('tanstack-source', () => ({ mark: 'SRC', name: 'TanStack Source' }))
    .otherwise((other) => ({
      mark: other.slice(0, CUSTOM_TRACKER_MARK_LENGTH).toUpperCase(),
      name: other,
    }))
}

export function trackerDisplayName(tracker: IssueTrackerId) {
  return match(tracker)
    .with('github', () => 'GitHub')
    .with('gitlab', () => 'GitLab')
    .with('tanstack-source', () => 'TanStack Source')
    .otherwise((other) => other)
}

/** Canonical issue key delegating to the shared `linkedIssueKey` contract helper. */
export function issueKeyOf(
  issue: Pick<IssueSummary, 'tracker' | 'host' | 'repository' | 'number' | 'url'>,
) {
  const parsed = linkedIssueIdentityFromUrl(issue.url)
  if (parsed !== null) {
    return linkedIssueKey({ ...parsed, tracker: parsed.tracker ?? issue.tracker })
  }
  const slash = issue.repository.lastIndexOf('/')
  const owner = slash > 0 ? issue.repository.slice(0, slash) : issue.repository
  const repo = slash > 0 ? issue.repository.slice(slash + 1) : issue.repository
  return linkedIssueKey({
    tracker: issue.tracker,
    host: issue.host.toLowerCase(),
    owner,
    repository: repo,
    number: issue.number,
    url: issue.url,
  })
}

/** Valid `https:` URL with no embedded credentials, or null for unsafe/malformed URLs. */
export function httpsUrlOrNull(raw: string) {
  try {
    const parsed = new URL(raw)
    if (parsed.protocol !== 'https:' || parsed.username !== '' || parsed.password !== '') {
      return null
    }
    return parsed.href
  } catch {
    return null
  }
}

/** Valid 6-digit hex color string (without leading `#`), or null for invalid host data. */
export function validHexColor(color: string | null | undefined) {
  if (color === null || color === undefined) return null
  const clean = color.startsWith('#') ? color.slice(1) : color
  return HEX_COLOR.test(clean) ? `#${clean}` : null
}

const UPDATED_TITLE = new Intl.DateTimeFormat(undefined, {
  dateStyle: 'medium',
  timeStyle: 'short',
})

export function formatIssueUpdatedAt(iso: string) {
  const time = Date.parse(iso)
  if (!Number.isFinite(time)) return null
  return { iso, time, title: UPDATED_TITLE.format(time) }
}
