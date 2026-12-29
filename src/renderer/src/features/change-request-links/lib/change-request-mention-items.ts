import type { IssueStateReason, IssueSummary } from '@shared/types/issue-tracker'
import type { LinkedChangeRequestProviderId } from '@shared/types/linked-change-request'
import type { LinkedIssue } from '@shared/types/linked-issue'
import type { ListedChangeRequest } from '@shared/types/git'
import {
  linkedChangeRequestIdentityFromUrl,
  linkedChangeRequestKey,
} from '@shared/utils/change-request-url'
import { linkedIssueIdentityFromUrl, linkedIssueKey } from '@shared/utils/issue-url'
import type { LinkedChangeRequestView } from '@/queries/linked-change-request-view'
import type { ChangeRequestMentionState } from '../model/change-request-mention'

/** A pull or merge request the `#` list offers. */
export interface ChangeRequestMentionItem {
  readonly kind: 'change-request'
  readonly key: string
  readonly url: string
  readonly provider: LinkedChangeRequestProviderId | null
  readonly number: number | null
  readonly title: string
  readonly state: ChangeRequestMentionState
  readonly author: string | null
  readonly linked: boolean
}

/** An issue the `#` list offers alongside pull requests. */
export interface IssueMentionItem {
  readonly kind: 'issue'
  readonly key: string
  readonly url: string
  readonly provider: null
  readonly number: number | null
  readonly title: string
  readonly state: 'open' | 'closed' | null
  readonly stateReason: IssueStateReason
  readonly author: string | null
  readonly linked: boolean
}

/** What `#` lists: pull/merge requests and issues. */
export type MentionCandidate = ChangeRequestMentionItem | IssueMentionItem

function listedItem(request: ListedChangeRequest) {
  const identity = linkedChangeRequestIdentityFromUrl(request.url)
  if (identity === null) return []
  const item: ChangeRequestMentionItem = {
    kind: 'change-request',
    key: linkedChangeRequestKey(identity),
    url: identity.url,
    provider: identity.provider,
    number: identity.number,
    title: request.title,
    state: request.state,
    author: request.author ?? null,
    linked: false,
  }
  return [item]
}

function linkedItem(view: LinkedChangeRequestView) {
  const item: ChangeRequestMentionItem = {
    kind: 'change-request',
    key: view.key,
    url: view.url,
    provider: view.provider,
    number: view.number,
    title: view.title ?? view.url,
    state: view.state,
    author: null,
    linked: true,
  }
  return item
}

function listedIssueItem(issue: IssueSummary) {
  const identity = linkedIssueIdentityFromUrl(issue.url, () => issue.tracker)
  const key = identity === null ? `url:${issue.url}` : linkedIssueKey(identity)
  const item: IssueMentionItem = {
    kind: 'issue',
    key,
    url: issue.url,
    provider: null,
    number: issue.number,
    title: issue.title,
    state: issue.state,
    stateReason: issue.stateReason,
    author: issue.author?.login ?? null,
    linked: false,
  }
  return item
}

function linkedIssueItem(link: LinkedIssue) {
  const item: IssueMentionItem = {
    kind: 'issue',
    key: link.key,
    url: link.identity.url,
    provider: null,
    number: link.identity.number,
    title: link.snapshot?.title ?? link.identity.url,
    state: link.snapshot?.state ?? null,
    stateReason: link.snapshot?.stateReason ?? null,
    author: null,
    linked: true,
  }
  return item
}

/**
 * The Session's linked requests and issues first, then the project's open requests and issues.
 */
export function changeRequestMentionItems(
  linked: readonly LinkedChangeRequestView[],
  listed: readonly ListedChangeRequest[],
  linkedIssues: readonly LinkedIssue[] = [],
  listedIssues: readonly IssueSummary[] = [],
) {
  const listedItems = listed.flatMap(listedItem)
  const listedByKey = new Map(listedItems.map((item) => [item.key, item]))
  const linkedItems = linked.map((view) => {
    const fresh = listedByKey.get(view.key)
    return fresh ? { ...fresh, linked: true } : linkedItem(view)
  })
  const linkedKeys = new Set(linkedItems.map((item) => item.key))

  const listedIssueItems = listedIssues.map(listedIssueItem)
  const listedIssueByKey = new Map(listedIssueItems.map((item) => [item.key, item]))
  const linkedIssueItems = linkedIssues.map((link) => {
    const fresh = listedIssueByKey.get(link.key)
    return fresh ? { ...fresh, linked: true } : linkedIssueItem(link)
  })
  const linkedIssueKeys = new Set(linkedIssueItems.map((item) => item.key))

  const candidates: readonly MentionCandidate[] = [
    ...linkedItems,
    ...linkedIssueItems,
    ...listedItems.filter((item) => !linkedKeys.has(item.key)),
    ...listedIssueItems.filter((item) => !linkedIssueKeys.has(item.key)),
  ]
  return candidates
}

const NUMBER_QUERY = /^\d+$/u

export function filterMentionCandidates(items: readonly MentionCandidate[], query: string) {
  if (query.length === 0) return items
  if (NUMBER_QUERY.test(query)) {
    const matching = items.filter((item) => String(item.number ?? '').startsWith(query))
    return [
      ...matching.filter((item) => String(item.number) === query),
      ...matching.filter((item) => String(item.number) !== query),
    ]
  }
  const word = query.toLocaleLowerCase()
  return items.filter(
    (item) =>
      item.title.toLocaleLowerCase().includes(word) ||
      (item.author?.toLocaleLowerCase().includes(word) ?? false),
  )
}
