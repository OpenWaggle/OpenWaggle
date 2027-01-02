import type { IssueDetail } from '@shared/types/issue-tracker'
import { describe, expect, it } from 'vitest'
import { detailAfterWrite } from '../issue-detail-merge'

const FIXED_BY = [
  {
    url: 'https://github.com/acme/widgets/pull/7',
    number: 7,
    title: 'Bound the calls',
    state: 'open',
  },
] as const

function detail(title: string, extra: Partial<IssueDetail> = {}) {
  const made: IssueDetail = {
    tracker: 'github',
    host: 'github.com',
    repository: 'acme/widgets',
    number: 3,
    url: 'https://github.com/acme/widgets/issues/3',
    title,
    state: 'open',
    stateReason: null,
    author: null,
    assignees: [],
    labels: [],
    commentCount: 0,
    createdAt: '2026-12-01T00:00:00Z',
    updatedAt: '2026-12-02T00:00:00Z',
    closedAt: null,
    body: '',
    reactions: [],
    locked: false,
    ...extra,
  }
  return made
}

describe('detailAfterWrite', () => {
  it('keeps the request that fixes the issue when the write reply has none', () => {
    const merged = detailAfterWrite(detail('Old', { fixedBy: FIXED_BY }), detail('New'))

    expect(merged.title).toBe('New')
    expect(merged.fixedBy).toEqual(FIXED_BY)
  })

  it('takes the reply as it is when it names the requests, or when none were read', () => {
    const named = detail('New', { fixedBy: [] })

    expect(detailAfterWrite(detail('Old', { fixedBy: FIXED_BY }), named)).toBe(named)
    const plain = detail('New')
    expect(detailAfterWrite(detail('Old'), plain)).toBe(plain)
    expect('fixedBy' in detailAfterWrite(detail('Old'), plain)).toBe(false)
  })
})
