import type { SessionId } from '@shared/types/brand'
import type { IssueWatch } from '@shared/types/change-request-watch'
import type { LinkedIssue } from '@shared/types/linked-issue'
import { linkedIssueKey, parseIssueUrl } from '@shared/utils/issue-url'
import { useRef, useState } from 'react'
import { useLinkedIssueActions, useSessionLinkedIssues } from './linked-issues'

/** What the Host answered when it did not start or stop the watch, or null when it did. */
function refusalOf(result: { readonly status: string; readonly message?: string }) {
  if (result.status === 'refused' || result.status === 'failed') {
    return result.message ?? 'The watch did not change.'
  }
  return null
}

const trimmed = (url: string) => url.trim().replace(/\/+$/u, '').toLowerCase()

/** The key the issue at this address has across every shape its address can take, if it parses. */
function keyOfAddress(url: string) {
  const identity = parseIssueUrl(url)
  return identity === null ? null : linkedIssueKey(identity)
}

/**
 * The Session's link to the issue at this address, if it has one. A link keeps the shape the
 * person pasted (`http://`, GitLab without `/-/`), so the address is matched by its key too.
 */
export function linkedIssueAt(issues: readonly LinkedIssue[], url: string) {
  const wanted = trimmed(url)
  const wantedKey = keyOfAddress(url)
  return (
    issues.find(
      (issue) =>
        trimmed(issue.identity.url) === wanted ||
        (wantedKey !== null && issue.key.toLowerCase() === wantedKey),
    ) ?? null
  )
}

/**
 * The words of the watch control for an issue, shared by the detail button and the Linked items
 * row so both say the same thing. `reference` names the issue for a screen reader.
 */
export function issueWatchText(watched: boolean, reference: string) {
  return watched
    ? {
        label: `Stop watching ${reference}`,
        title: 'Stop watching. The agent no longer hears about this issue.',
      }
    : {
        label: `Watch ${reference}`,
        title:
          'Watch this issue. The agent hears about comments, closing, reopening, labels and assignees.',
      }
}

/**
 * Turns the watch of an issue on or off for one Session (CONTEXT.md, Change request watch).
 * `toggle` answers the Host's refusal to show, or null when it changed (or one is in flight).
 * Starting an issue that is not linked links it first, as the Host does.
 */
export function useIssueWatchToggle(sessionId: SessionId, url: string) {
  const actions = useLinkedIssueActions(sessionId)
  const [pending, setPending] = useState(false)
  const busy = useRef(false)

  async function toggle(watched: boolean) {
    if (busy.current) return null
    busy.current = true
    setPending(true)
    try {
      const target = { url }
      const result = watched ? await actions.stopWatch(target) : await actions.startWatch(target)
      return refusalOf(result)
    } finally {
      busy.current = false
      setPending(false)
    }
  }

  return { pending, toggle }
}

/**
 * Whether a Session watches the issue at `url`, kept current with the Session's linked issues
 * (`session-issues-changed` moves it when the poller reads or ends the watch). Off while the
 * links are unread or the issue is not linked to the Session.
 */
export function useIssueWatch(sessionId: SessionId, url: string) {
  const { issues, loaded } = useSessionLinkedIssues(sessionId)
  const watch: IssueWatch | null = linkedIssueAt(issues, url)?.watch ?? null
  return { loaded, watch, watched: watch !== null, ...useIssueWatchToggle(sessionId, url) }
}
