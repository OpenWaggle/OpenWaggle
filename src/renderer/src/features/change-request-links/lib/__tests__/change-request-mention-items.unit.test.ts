import { SessionId } from '@shared/types/brand'
import type { ListedChangeRequest } from '@shared/types/git'
import {
  linkedChangeRequestIdentityFromUrl,
  linkedChangeRequestKey,
} from '@shared/utils/change-request-url'
import { describe, expect, it } from 'vitest'
import type { LinkedChangeRequestView } from '@/queries/linked-change-request-view'
import { changeRequestMentionItems, filterMentionCandidates } from '../change-request-mention-items'

function listed(number: number, title: string, author?: string) {
  const request: ListedChangeRequest = {
    title,
    url: `https://github.com/acme/app/pull/${number}`,
    baseRef: 'main',
    headRef: `branch-${number}`,
    state: 'open',
    ...(author === undefined ? {} : { author }),
  }
  return request
}

function linkedView(number: number, title: string | null) {
  const url = `https://github.com/acme/app/pull/${number}`
  const identity = linkedChangeRequestIdentityFromUrl(url)
  if (identity === null) throw new Error(`not a request address: ${url}`)
  const view: LinkedChangeRequestView = {
    sessionId: SessionId('session-1'),
    key: linkedChangeRequestKey(identity),
    url,
    provider: 'github',
    host: 'github.com',
    repository: 'acme/app',
    number,
    title,
    state: 'merged',
    draft: false,
    checks: { state: 'unknown', passed: 0, failed: 0, pending: 0, waiting: 0, failedNames: [] },
    reviewDecision: null,
    unresolvedCommentCount: null,
    source: 'person',
    linkedAt: 0,
    readAt: null,
    watched: false,
    watch: null,
  }
  return view
}

describe('changeRequestMentionItems', () => {
  it('lists the linked requests first, then the open ones not linked', () => {
    const items = changeRequestMentionItems(
      [linkedView(3, 'Linked earlier')],
      [listed(12, 'Fix login', 'octocat'), listed(3, 'Linked earlier, renamed', 'hubot')],
    )

    expect(items.map((item) => [item.number, item.linked])).toEqual([
      [3, true],
      [12, false],
    ])
  })

  it('keeps the list’s newer title, state and author for a linked request it also holds', () => {
    const [item] = changeRequestMentionItems(
      [linkedView(3, 'Old title')],
      [listed(3, 'New title', 'hubot')],
    )

    expect(item).toMatchObject({ title: 'New title', state: 'open', author: 'hubot', linked: true })
  })

  it('shows a linked request the Host has not read yet by its address', () => {
    const [item] = changeRequestMentionItems([linkedView(9, null)], [])

    expect(item).toMatchObject({ title: 'https://github.com/acme/app/pull/9', author: null })
  })

  it('gives no author when an older Host lists none', () => {
    const [item] = changeRequestMentionItems([], [listed(5, 'No author')])

    expect(item?.author).toBeNull()
  })
})

describe('filterMentionCandidates', () => {
  const items = changeRequestMentionItems(
    [],
    [
      listed(123, 'Speed up search', 'octocat'),
      listed(12, 'Fix login', 'hubot'),
      listed(7, 'Docs', 'Octocat'),
    ],
  )

  it('keeps every item for an empty query', () => {
    expect(filterMentionCandidates(items, '')).toHaveLength(3)
  })

  it('matches a number by its start, the exact number first', () => {
    expect(filterMentionCandidates(items, '12').map((item) => item.number)).toEqual([12, 123])
  })

  it('matches a word in the title or the author, in any case', () => {
    expect(filterMentionCandidates(items, 'LOGIN').map((item) => item.number)).toEqual([12])
    expect(filterMentionCandidates(items, 'octo').map((item) => item.number)).toEqual([123, 7])
  })
})
