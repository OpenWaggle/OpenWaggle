import type { LinkedChangeRequestProviderId } from '@shared/types/linked-change-request'
import type { ListedChangeRequest } from '@shared/types/git'
import {
  linkedChangeRequestIdentityFromUrl,
  linkedChangeRequestKey,
} from '@shared/utils/change-request-url'
import type { LinkedChangeRequestView } from '@/queries/linked-change-request-view'
import type { ChangeRequestMentionState } from '../model/change-request-mention'

/** A pull or merge request the `#` list offers. */
export interface ChangeRequestMentionItem {
  readonly kind: 'change-request'
  /** The request's key across Sessions, so a linked request is not listed twice. */
  readonly key: string
  readonly url: string
  /** Its host's provider, which writes the number (`!12` on GitLab); null for an unknown host. */
  readonly provider: LinkedChangeRequestProviderId | null
  readonly number: number | null
  readonly title: string
  readonly state: ChangeRequestMentionState
  readonly author: string | null
  /** Linked to this Session: listed first, whatever its state. */
  readonly linked: boolean
}

/** What `#` lists. Issues join as a second kind with their own `kind`. */
export type MentionCandidate = ChangeRequestMentionItem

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

/**
 * The Session's linked requests first, then the project's open ones it does not link. A linked
 * request the list also holds keeps the list's title, state and author, which are newer.
 */
export function changeRequestMentionItems(
  linked: readonly LinkedChangeRequestView[],
  listed: readonly ListedChangeRequest[],
) {
  const listedItems = listed.flatMap(listedItem)
  const listedByKey = new Map(listedItems.map((item) => [item.key, item]))
  const linkedItems = linked.map((view) => {
    const fresh = listedByKey.get(view.key)
    return fresh ? { ...fresh, linked: true } : linkedItem(view)
  })
  const linkedKeys = new Set(linkedItems.map((item) => item.key))
  return [...linkedItems, ...listedItems.filter((item) => !linkedKeys.has(item.key))]
}

const NUMBER_QUERY = /^\d+$/u

/**
 * A number keeps the requests whose number starts with it, the exact one first; a word keeps those
 * whose title or author holds it. An empty query keeps all.
 */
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
