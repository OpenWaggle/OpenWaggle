import { NO_ISSUE_CAPABILITIES } from '@shared/types/issue-tracker'
import { describe, expect, it, vi } from 'vitest'
import type { IssueTrackerDriver } from '../../../ports/issue-tracker-driver'
import {
  type IssuePageBackend,
  listIssuesFromWindow,
  readIssueTemplatesFromWindow,
} from '../issue-page-api'
import { createIssueFromWindow } from '../issue-page-write-api'
import { createIssueTrackerService } from '../issue-tracker-service'

function makeTestHarness(options: {
  readonly hosts?: readonly { readonly tracker: string; readonly host: string }[]
  readonly trackerByHost?: Readonly<Record<string, string | null>>
}) {
  const listInvolvingViewer = vi.fn(async () => ({
    ok: true as const,
    value: { items: [], nextCursor: null },
  }))
  const templates = vi.fn(async () => ({
    ok: true as const,
    value: { templates: [], blankIssuesEnabled: true, contactLinks: [] },
  }))
  const create = vi.fn(async () => ({
    ok: true as const,
    value: {
      tracker: 'github',
      host: 'github.com',
      repository: 'acme/widgets',
      number: 1,
      url: 'https://github.com/acme/widgets/issues/1',
      title: 'Created',
      state: 'open' as const,
      stateReason: null,
      author: null,
      assignees: [],
      labels: [],
      commentCount: 0,
      createdAt: '2026-12-01T00:00:00Z',
      updatedAt: '2026-12-01T00:00:00Z',
      closedAt: null,
    },
  }))

  const driver: IssueTrackerDriver = {
    id: 'github',
    capabilities: {
      ...NO_ISSUE_CAPABILITIES,
      listStates: ['open', 'closed', 'all'],
      hostWideList: true,
      create: true,
      templates: true,
    },
    list: vi.fn(async () => ({ ok: true as const, value: { items: [], nextCursor: null } })),
    listInvolvingViewer,
    detail: vi.fn(async () => ({
      ok: false as const,
      code: 'not-found' as const,
      message: 'none',
    })),
    templates,
    create,
  }
  const service = createIssueTrackerService({ drivers: [driver] })
  const backend: IssuePageBackend = {
    service: (run) => run(service),
    hosts: async () => options.hosts ?? [{ tracker: 'github', host: 'github.com' }],
    projects: async () => [],
    trackerForHost: async (host) => options.trackerByHost?.[host] ?? null,
    linkCreatedIssue: async () => undefined,
  }

  return { backend, listInvolvingViewer, templates, create }
}

describe('issue window channel host trust and template refresh', () => {
  it('intersects query.page with configured hosts in listIssuesFromWindow', async () => {
    const { backend, listInvolvingViewer } = makeTestHarness({
      hosts: [{ tracker: 'github', host: 'github.com' }],
    })

    const untrusted = await listIssuesFromWindow(
      {
        view: 'involved',
        state: 'open',
        page: { tracker: 'gitlab', host: 'attacker.example', cursor: 'p2' },
      },
      backend,
    )
    expect(untrusted).toEqual({ ok: true, value: { hosts: [], projects: [] } })

    const mismatch = await listIssuesFromWindow(
      {
        view: 'involved',
        state: 'open',
        page: { tracker: 'gitlab', host: 'github.com', cursor: 'p2' },
      },
      backend,
    )
    expect(mismatch).toEqual({ ok: true, value: { hosts: [], projects: [] } })
    expect(listInvolvingViewer).not.toHaveBeenCalled()

    const trusted = await listIssuesFromWindow(
      {
        view: 'involved',
        state: 'open',
        page: { tracker: 'github', host: 'github.com', cursor: 'p2' },
      },
      backend,
    )
    expect(trusted.ok && trusted.value.hosts).toHaveLength(1)
    expect(listInvolvingViewer).toHaveBeenCalledOnce()
  })

  it('rejects untrusted or mismatched hosts in readIssueTemplatesFromWindow and honors fresh', async () => {
    const { backend, templates } = makeTestHarness({
      trackerByHost: { 'github.com': 'github' },
    })

    const untrusted = await readIssueTemplatesFromWindow(
      { tracker: 'gitlab', host: 'attacker.example', repository: 'acme/widgets' },
      backend,
    )
    expect(untrusted).toMatchObject({ ok: true, value: { ok: false, code: 'unsupported' } })

    const mismatch = await readIssueTemplatesFromWindow(
      { tracker: 'gitlab', host: 'github.com', repository: 'acme/widgets' },
      backend,
    )
    expect(mismatch).toMatchObject({ ok: true, value: { ok: false, code: 'unsupported' } })
    expect(templates).not.toHaveBeenCalled()

    const target = { tracker: 'github', host: 'github.com', repository: 'acme/widgets' }
    await readIssueTemplatesFromWindow(target, backend)
    await readIssueTemplatesFromWindow(target, backend)
    expect(templates).toHaveBeenCalledTimes(1)

    await readIssueTemplatesFromWindow(target, backend, { fresh: true })
    expect(templates).toHaveBeenCalledTimes(2)
  })

  it('rejects untrusted or mismatched hosts in createIssueFromWindow', async () => {
    const { backend, create } = makeTestHarness({
      trackerByHost: { 'github.com': 'github' },
    })

    const untrusted = await createIssueFromWindow(
      {
        target: { tracker: 'gitlab', host: 'attacker.example', repository: 'acme/widgets' },
        title: 'Nope',
      },
      backend,
    )
    expect(untrusted).toMatchObject({
      ok: true,
      value: { status: 'refused', code: 'unsupported' },
    })

    const mismatch = await createIssueFromWindow(
      {
        target: { tracker: 'gitlab', host: 'github.com', repository: 'acme/widgets' },
        title: 'Wrong tracker',
      },
      backend,
    )
    expect(mismatch).toMatchObject({
      ok: true,
      value: { status: 'refused', code: 'unsupported' },
    })
    expect(create).not.toHaveBeenCalled()
  })
})
