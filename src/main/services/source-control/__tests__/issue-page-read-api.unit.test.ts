import { NO_ISSUE_CAPABILITIES, type IssueTarget } from '@shared/types/issue-tracker'
import { describe, expect, it, vi } from 'vitest'
import type { IssueTrackerDriver } from '../../../ports/issue-tracker-driver'
import { type IssuePageBackend, readIssueFromWindow } from '../issue-page-api'
import { createIssueTrackerService } from '../issue-tracker-service'

function harness(trackers: Readonly<Record<string, string | null>>) {
  const seen: IssueTarget[] = []
  const detail = vi.fn(async (target: IssueTarget) => {
    seen.push(target)
    return {
      ok: true as const,
      value: {
        tracker: target.tracker,
        host: target.host,
        repository: `${target.owner}/${target.repository}`,
        number: target.number,
        url: `https://${target.host}/${target.owner}/${target.repository}/-/issues/${target.number}`,
        title: 'An issue',
        state: 'open' as const,
        stateReason: null,
        author: null,
        assignees: [],
        labels: [],
        commentCount: 0,
        createdAt: '2026-12-01T00:00:00Z',
        updatedAt: '2026-12-01T00:00:00Z',
        closedAt: null,
        body: '',
        reactions: [],
        locked: false,
      },
    }
  })
  const drivers = ['github', 'gitlab', 'tanstack-source'].map((id) => {
    const driver: IssueTrackerDriver = {
      id,
      capabilities: { ...NO_ISSUE_CAPABILITIES, listStates: ['open'] },
      list: vi.fn(async () => ({ ok: true as const, value: { items: [], nextCursor: null } })),
      detail,
    }
    return driver
  })
  const service = createIssueTrackerService({ drivers })
  const backend: IssuePageBackend = {
    service: (run) => run(service),
    hosts: async () => [],
    projects: async () => [],
    trackerForHost: async (host) => trackers[host] ?? null,
    linkCreatedIssue: async () => undefined,
  }
  return { backend, seen }
}

async function open(url: string, backend: IssuePageBackend) {
  const answer = await readIssueFromWindow({ url }, 'detail', backend)
  if (!answer.ok) throw new Error(answer.invalid)
  if (answer.value.section !== 'detail') throw new Error('Expected the detail section.')
  return answer.value.outcome
}

describe('reading an issue the Issues page opened', () => {
  it('opens an issue of a self-managed GitLab host in a nested group', async () => {
    const { backend, seen } = harness({ 'gitlab.example.test': 'gitlab' })

    for (const path of [
      '/acme/platform/widgets/-/issues/17',
      '/acme/platform/widgets/-/work_items/18',
      '/acme/platform/widgets/issues/19',
    ]) {
      const outcome = await open(`https://gitlab.example.test${path}`, backend)
      expect(outcome.ok, path).toBe(true)
    }
    expect(seen).toEqual(
      [17, 18, 19].map((number) => ({
        tracker: 'gitlab',
        host: 'gitlab.example.test',
        owner: 'acme/platform',
        repository: 'widgets',
        number,
      })),
    )
  })

  it('keeps opening an issue of a GitHub Enterprise host and a TanStack Source host (regression guard)', async () => {
    const { backend, seen } = harness({
      'ghe.example.test': 'github',
      'forge.example.test': 'tanstack-source',
    })

    expect((await open('https://ghe.example.test/acme/widgets/issues/4', backend)).ok).toBe(true)
    expect((await open('https://forge.example.test/@acme/widgets/issues/5', backend)).ok).toBe(true)
    expect(seen.map((target) => [target.tracker, target.owner, target.number])).toEqual([
      ['github', 'acme', 4],
      ['tanstack-source', 'acme', 5],
    ])
  })

  it('still refuses an unknown host, a host of another tracker and a non-issue address', async () => {
    const { backend, seen } = harness({ 'gitlab.example.test': 'gitlab' })

    expect(await open('https://unknown.example.test/acme/widgets/issues/4', backend)).toMatchObject(
      {
        ok: false,
        code: 'unsupported',
      },
    )
    expect(await open('https://gitlab.example.test/@acme/widgets/issues/4', backend)).toMatchObject(
      {
        ok: false,
        code: 'unsupported',
      },
    )
    expect(
      await open('https://gitlab.example.test/acme/widgets/-/merge_requests/4', backend),
    ).toEqual({
      ok: false,
      code: 'invalid-target',
      message: 'This address is not a recognized issue URL.',
    })
    expect(seen).toEqual([])
  })
})
