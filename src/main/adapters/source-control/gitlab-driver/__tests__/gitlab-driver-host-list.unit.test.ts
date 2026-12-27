import type { ChangeRequestHostListInput } from '../../../../ports/change-request-driver'
import { describe, expect, it } from 'vitest'
import { createGitlabChangeRequests } from '../gitlab-change-request-driver'
import {
  data,
  fakeGlab,
  type GlabReply,
  HOST,
  ok,
  queryOf,
  summaryNode,
  variablesOf,
} from './gitlab-driver-fixtures'

function gitlab(replies: readonly GlabReply[]) {
  const fake = fakeGlab(replies)
  return { ...fake, driver: createGitlabChangeRequests({ glab: fake.glab }).driver }
}

function input(overrides: Partial<ChangeRequestHostListInput> = {}) {
  const value: ChangeRequestHostListInput = {
    target: { provider: 'gitlab', host: HOST },
    involvement: 'mine',
    state: 'open',
    limit: 2,
    ...overrides,
  }
  return value
}

interface Row {
  readonly iid: string
  readonly at: string
  readonly project?: string
}

function list(rows: readonly Row[], more = false, count: number | null = rows.length) {
  const last = rows.at(-1)
  return data({
    currentUser: {
      list: {
        count,
        pageInfo: { hasNextPage: more, endCursor: last === undefined ? null : `c${last.iid}` },
        edges: rows.map((row) => ({
          cursor: `c${row.iid}`,
          node: {
            ...summaryNode({ iid: row.iid, updatedAt: row.at }),
            project: { fullPath: row.project ?? 'acme/platform/app' },
          },
        })),
      },
    },
  })
}

function schemaError(message: string) {
  return ok({ errors: [{ message, extensions: { code: 'argumentNotAccepted' } }] })
}

/** The list field and its arguments a recorded call asked for. */
function fieldOf(call: Parameters<typeof queryOf>[0]) {
  return /list: (?<field>.+?)\)/u.exec(queryOf(call))?.groups?.field ?? ''
}

describe('GitLab host-wide list', () => {
  it("lists the person's requests across the host in one call, rows naming their own project", async () => {
    const { driver, calls } = gitlab([
      list([{ iid: '9', at: '2027-01-02T00:00:00Z', project: 'other-group/tool' }], true, 41),
    ])
    const page = await driver.listInvolvingViewer?.(input())
    expect(page).toMatchObject({
      ok: true,
      value: {
        items: [
          {
            number: 9,
            repository: {
              provider: 'gitlab',
              host: HOST,
              owner: 'other-group',
              repository: 'tool',
            },
          },
        ],
        totalCount: 41,
      },
    })
    expect(page?.ok && page.value.nextCursor).toBe(
      JSON.stringify({ v: 1, lists: [{ after: 'c9', done: false }] }),
    )
    expect(fieldOf(calls[0])).toContain('authoredMergeRequests(')
    expect(fieldOf(calls[0])).toContain('includeAssigned: true')
    expect(variablesOf(calls[0])).toEqual({ state: 'opened', first: 2, after: null })
  })

  it.each([
    [
      'review-requested',
      'reviewRequestedMergeRequests(',
      'reviewStates: [UNREVIEWED, REVIEW_STARTED, UNAPPROVED]',
    ],
    ['authored', 'authoredMergeRequests(', 'sort: UPDATED_DESC'],
    ['assigned', 'assignedMergeRequests(', 'sort: UPDATED_DESC'],
  ] as const)('reads %s from its own list', async (involvement, field, argument) => {
    const { driver, calls } = gitlab([list([])])
    expect(await driver.listInvolvingViewer?.(input({ involvement }))).toMatchObject({
      ok: true,
      value: { items: [], nextCursor: null },
    })
    expect(fieldOf(calls[0])).toContain(field)
    expect(fieldOf(calls[0])).toContain(argument)
  })

  it('merges "involved" from two lists, newest first, without a request twice, and pages each list', async () => {
    const { driver, calls } = gitlab([
      list(
        [
          { iid: '3', at: '2027-01-03T00:00:00Z' },
          { iid: '1', at: '2027-01-01T00:00:00Z' },
        ],
        true,
      ),
      list([
        { iid: '3', at: '2027-01-03T00:00:00Z' },
        { iid: '2', at: '2027-01-02T00:00:00Z' },
      ]),
      list([{ iid: '0', at: '2026-12-31T00:00:00Z' }]),
    ])
    const first = await driver.listInvolvingViewer?.(input({ involvement: 'involved' }))
    expect(first?.ok && first.value.items.map((row) => row.number)).toEqual([3, 2])
    expect(first?.ok && first.value.totalCount).toBeUndefined()
    expect(fieldOf(calls[1])).toContain('reviewRequestedMergeRequests(')
    expect(fieldOf(calls[1])).not.toContain('reviewStates')
    const cursor = first?.ok ? (first.value.nextCursor ?? undefined) : undefined
    expect(cursor).toBe(
      JSON.stringify({
        v: 1,
        lists: [
          { after: 'c3', done: false },
          { after: 'c2', done: true },
        ],
      }),
    )
    const second = await driver.listInvolvingViewer?.(
      input({ involvement: 'involved', cursor: cursor ?? '' }),
    )
    expect(second?.ok && second.value.items.map((row) => row.number)).toEqual([0])
    expect(variablesOf(calls[2])).toMatchObject({ after: 'c3' })
    expect(calls).toHaveLength(3)
  })

  it('stops the merge where a list with more pages ran out, so no row comes out of order', async () => {
    const { driver } = gitlab([
      list([{ iid: '3', at: '2027-01-03T00:00:00Z' }], true),
      list([
        { iid: '2', at: '2027-01-02T00:00:00Z' },
        { iid: '1', at: '2027-01-01T00:00:00Z' },
      ]),
    ])
    const page = await driver.listInvolvingViewer?.(input({ involvement: 'involved' }))
    expect(page?.ok && page.value.items.map((row) => row.number)).toEqual([3])
    expect(page?.ok && page.value.nextCursor).toBe(
      JSON.stringify({
        v: 1,
        lists: [
          { after: 'c3', done: false },
          { after: null, done: false },
        ],
      }),
    )
  })

  it('mergeStreams moves past a page whose every row GitLab sent without its node', async () => {
    // A row the account may not read comes as an edge with a null node; the page has more after it.
    const hidden = data({
      currentUser: {
        list: {
          count: 3,
          pageInfo: { hasNextPage: true, endCursor: 'c9' },
          edges: [{ cursor: 'c9', node: null }],
        },
      },
    })
    const { driver } = gitlab([hidden])
    const sent = JSON.stringify({ v: 1, lists: [{ after: 'c8', done: false }] })
    const page = await driver.listInvolvingViewer?.(input({ cursor: sent }))
    expect(page).toMatchObject({ ok: true, value: { items: [] } })
    expect(page?.ok && page.value.nextCursor).toBe(
      JSON.stringify({ v: 1, lists: [{ after: 'c9', done: false }] }),
    )
  })

  it('applies draft and labels in the query, declaring only the variables it uses', async () => {
    const { driver, calls } = gitlab([list([])])
    await driver.listInvolvingViewer?.(input({ filters: { draft: false, labels: ['bug', 'ui'] } }))
    expect(queryOf(calls[0])).toContain('$draft: Boolean')
    expect(fieldOf(calls[0])).toContain('labelName: $labels')
    expect(variablesOf(calls[0])).toMatchObject({ draft: false, labels: ['bug', 'ui'] })
    const plain = gitlab([list([])])
    await plain.driver.listInvolvingViewer?.(input())
    expect(queryOf(plain.calls[0])).not.toContain('$draft')
    expect(queryOf(plain.calls[0])).not.toContain('$labels')
  })

  it('asks an older host again without an argument it refuses, and remembers that per host', async () => {
    const { driver, calls } = gitlab([
      schemaError(
        "Field 'list' doesn't accept argument 'includeAssigned' (Did you mean `labelName`?)",
      ),
      list([{ iid: '5', at: '2027-01-01T00:00:00Z' }]),
      list([]),
      schemaError(
        "Argument 'reviewStates' on Field 'list' has an invalid value ([UNREVIEWED, REVIEW_STARTED, UNAPPROVED]).",
      ),
      list([]),
    ])
    const mine = await driver.listInvolvingViewer?.(input({ filters: { labels: ['bug'] } }))
    expect(mine?.ok && mine.value.items.map((row) => row.number)).toEqual([5])
    expect(fieldOf(calls[1])).not.toContain('includeAssigned')
    expect(fieldOf(calls[1])).toContain('labelName')
    await driver.listInvolvingViewer?.(input())
    expect(fieldOf(calls[2])).not.toContain('includeAssigned')
    await driver.listInvolvingViewer?.(input({ involvement: 'review-requested' }))
    expect(fieldOf(calls[4])).toContain('reviewRequestedMergeRequests(')
    expect(fieldOf(calls[4])).not.toContain('reviewStates')
    expect(calls).toHaveLength(5)
  })

  it('keeps the argument for another host', async () => {
    const { driver, calls } = gitlab([
      schemaError("Field 'list' doesn't accept argument 'includeAssigned'"),
      list([]),
      list([]),
    ])
    await driver.listInvolvingViewer?.(input())
    await driver.listInvolvingViewer?.(
      input({ target: { provider: 'gitlab', host: 'gitlab.com' } }),
    )
    expect(fieldOf(calls[2])).toContain('includeAssigned: true')
  })

  it('reports any other GraphQL error as it is, a "Did you mean" hint included', async () => {
    const { driver, calls } = gitlab([
      schemaError(
        "Field 'list' doesn't accept argument 'stateX' (Did you mean `includeAssigned`?)",
      ),
    ])
    expect(await driver.listInvolvingViewer?.(input())).toMatchObject({
      ok: false,
      code: 'unknown',
    })
    expect(calls).toHaveLength(1)
  })

  it('answers not-authenticated when glab has no sign-in, and refuses a cursor it did not give', async () => {
    const { driver } = gitlab([data({ currentUser: null })])
    expect(await driver.listInvolvingViewer?.(input())).toMatchObject({
      ok: false,
      code: 'not-authenticated',
    })
    expect(await driver.listInvolvingViewer?.(input({ cursor: 'c9' }))).toMatchObject({
      ok: false,
      code: 'invalid-target',
    })
  })

  it('refuses a cursor of another version', async () => {
    const { driver, calls } = gitlab([])
    const cursor = JSON.stringify({ v: 2, lists: [{ after: null, done: false }] })

    expect(await driver.listInvolvingViewer?.(input({ cursor }))).toMatchObject({
      ok: false,
      code: 'invalid-target',
    })
    expect(calls).toHaveLength(0)
  })
})
