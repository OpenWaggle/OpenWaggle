import type { IssueHostList, IssuePageList, IssuePageRow } from '@shared/types/issue-page'
import { fromPartial } from '@total-typescript/shoehorn'
import { describe, expect, it } from 'vitest'
import { assignedIssuesFigure } from '../issue-figure-count'

function row(number: number) {
  return fromPartial<IssuePageRow>({
    url: `https://github.com/acme/widgets/issues/${String(number)}`,
  })
}

function host(name: string, rows: readonly IssuePageRow[], nextCursor: string | null) {
  return {
    tracker: 'github',
    host: name,
    scope: 'host',
    capabilities: null,
    outcome: { ok: true, value: { items: rows, nextCursor } },
  } satisfies IssueHostList
}

describe('assignedIssuesFigure', () => {
  it('counts the issues of every host that answered', () => {
    const list: IssuePageList = {
      hosts: [
        host('github.com', [row(1), row(2)], null),
        host('gitlab.example.test', [row(3)], null),
      ],
      projects: [],
    }
    expect(assignedIssuesFigure(list)).toEqual({ count: 3, capped: false })
  })

  it('is "at least" when a host holds more than its first page', () => {
    const list: IssuePageList = { hosts: [host('github.com', [row(1)], 'next')], projects: [] }
    expect(assignedIssuesFigure(list)).toEqual({ count: 1, capped: true })
  })

  it('adds nothing for a host that failed', () => {
    const failed: IssueHostList = {
      ...host('gitlab.example.test', [], null),
      outcome: { ok: false, code: 'forbidden', message: 'down' },
    }
    const list: IssuePageList = {
      hosts: [host('github.com', [row(1)], null), failed],
      projects: [],
    }
    expect(assignedIssuesFigure(list)).toEqual({ count: 1, capped: false })
  })
})
