import type { SourceControlRepositoryIdentity } from '@shared/types/change-request'
import type { ChangeRequestListQuery } from '@shared/types/change-request-page'
import { describe, expect, it, vi } from 'vitest'
import { listChangeRequestsFromWindow } from '../change-request-page-api'
import { pageBackend, row } from './change-request-page-fixtures'
import { fakeDriver, ok } from './change-request-service-fixtures'

/*
 * A host whose driver cannot list across the host. Every driver OpenWaggle ships can, so a fake
 * driver without `listInvolvingViewer` stands in for one.
 */

const TOOL: SourceControlRepositoryIdentity = {
  provider: 'gitlab',
  host: 'gitlab.example.com',
  owner: 'group/sub',
  repository: 'tool',
}

function backendWith(items: ReturnType<typeof row>[]) {
  const list = vi.fn(async () => ok({ items, nextCursor: null }))
  const driver = fakeDriver({
    id: 'gitlab',
    viewer: vi.fn(async () => ok({ login: 'mona' })),
    list,
  })
  const { backend } = pageBackend([driver], {
    hosts: [{ provider: 'gitlab', host: TOOL.host }],
    projects: [{ projectPath: '/work/tool', repository: TOOL }],
  })
  return { backend, list }
}

function query(overrides: Partial<ChangeRequestListQuery> = {}) {
  const value: ChangeRequestListQuery = { view: 'mine', state: 'open', filters: {}, ...overrides }
  return value
}

async function hostOutcome(answer: ReturnType<typeof listChangeRequestsFromWindow>) {
  const settled = await answer
  return settled.ok ? settled.value.hosts[0]?.outcome : settled
}

describe("a host listed through the person's projects", () => {
  it.each([
    [
      'review-requested',
      'OpenWaggle cannot tell which requests on gitlab.example.com wait on your review yet.',
    ],
    [
      'involved',
      'OpenWaggle cannot tell which requests on gitlab.example.com involve you yet. Use "Mine" there.',
    ],
  ] as const)(
    "refuses %s with the view's own sentence, without reading the host",
    async (view, message) => {
      const { backend, list } = backendWith([])
      expect(await hostOutcome(listChangeRequestsFromWindow(query({ view }), backend))).toEqual({
        ok: false,
        code: 'unsupported',
        message,
      })
      expect(list).not.toHaveBeenCalled()
    },
  )

  it('refuses a state its driver cannot list', async () => {
    const { backend } = backendWith([])
    expect(
      await hostOutcome(listChangeRequestsFromWindow(query({ state: 'merged' }), backend)),
    ).toEqual({
      ok: false,
      code: 'unsupported',
      message: 'OpenWaggle cannot list merged requests on gitlab.example.com.',
    })
  })

  it("keeps the person's requests, leaving out a row that names no author instead of refusing the host", async () => {
    const { backend } = backendWith([
      row(5, TOOL, { author: 'Mona' }),
      row(6, TOOL, { author: null }),
      row(7, TOOL, { author: 'hubot' }),
    ])
    const outcome = await hostOutcome(listChangeRequestsFromWindow(query(), backend))
    expect(outcome?.ok ? outcome.value.items.map((item) => item.number) : outcome).toEqual([5])
  })
})
