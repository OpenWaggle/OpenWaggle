import {
  SOURCE_CONTROL_PROVIDER_IDS,
  type SourceControlRepositoryIdentity,
} from '@shared/types/change-request'
import type { IssueDetail } from '@shared/types/issue-tracker'
import { issueNumberText } from './issue-presentation'

/*
 * What "Work on this" for an issue seeds the new Session's composer with, and the repository its
 * clone dialog names. Both read the issue the page already holds.
 */

/** Longest stretch of the issue's description the seed carries, before an ellipsis. */
export const ISSUE_SEED_BODY_LIMIT = 1_200

const ELLIPSIS = '…'
const EXTRA_BLANK_LINES = /\n{3,}/gu

/** The description's first `limit` characters, cut at a word when it is long, or null when empty. */
function bodyExcerpt(body: string, limit: number) {
  const text = body.replaceAll('\r\n', '\n').replace(EXTRA_BLANK_LINES, '\n\n').trim()
  if (text === '') return null
  if (text.length <= limit) return text
  const cut = text.slice(0, limit)
  const lastSpace = cut.search(/\s\S*$/u)
  return `${(lastSpace > 0 ? cut.slice(0, lastSpace) : cut).trimEnd()}${ELLIPSIS}`
}

/**
 * The composer's text for a Session that works on `issue`: the title and the address (what a `#`
 * chip says: the agent reads the URL), then a bounded excerpt of the description. The person edits
 * it and sends it; nothing is sent for them.
 */
export function issueWorkOnSeed(issue: Pick<IssueDetail, 'number' | 'title' | 'url' | 'body'>) {
  const opening = `Work on ${issueNumberText(issue.number)} ${issue.title.trim()}: ${issue.url}`
  const excerpt = bodyExcerpt(issue.body, ISSUE_SEED_BODY_LIMIT)
  return excerpt === null ? opening : `${opening}\n\n${excerpt}`
}

function isProviderId(tracker: string): tracker is SourceControlRepositoryIdentity['provider'] {
  return SOURCE_CONTROL_PROVIDER_IDS.some((id) => id === tracker)
}

/**
 * The issue's repository as the clone dialog names it, or null when the tracker is one OpenWaggle
 * cannot clone from (an extension's tracker). The issue's `repository` is `owner/name`, with the
 * owner holding GitLab's groups.
 */
export function issueCloneRepository(issue: Pick<IssueDetail, 'tracker' | 'host' | 'repository'>) {
  const slash = issue.repository.lastIndexOf('/')
  if (slash <= 0 || slash >= issue.repository.length - 1 || !isProviderId(issue.tracker)) {
    return null
  }
  return {
    provider: issue.tracker,
    host: issue.host,
    owner: issue.repository.slice(0, slash),
    repository: issue.repository.slice(slash + 1),
  }
}
