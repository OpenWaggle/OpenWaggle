import { describe, expect, it } from 'vitest'
import { HOST, reply, T0, TARGET } from './source-fake-server'
import { checkRuns, files, mergeChecks, pull, sourceDriver, VISIBLE } from './source-replies'

/*
 * Links a host gives (#702 PR 5, review 1). The window hands a link it opens to the operating
 * system (`external-navigation.ts`), so a link that is not `https:` is dropped, and a request's
 * own page falls back to the address the driver builds.
 */

const PAGE = `https://${HOST}/@acme/app/pull/7`

describe('TanStack Source links', () => {
  // source-driver-pull.ts and source-driver-check-runs.ts passed `htmlUrl` and a run's `url` on.
  it("builds the request's page and drops a check's link when the host's is not https", async () => {
    const [job, lint] = checkRuns()
    const { driver } = sourceDriver([
      reply(pull({ htmlUrl: 'javascript:alert(1)' })),
      reply([
        { ...job, url: 'file:///etc/passwd' },
        { ...lint, url: 'http://ci.example.test/9' },
      ]),
      reply(mergeChecks()),
      reply(files()),
    ])

    const outcome = await driver.detail(TARGET)

    expect(outcome).toMatchObject({
      ok: true,
      value: {
        url: PAGE,
        checks: [
          { name: 'test', url: null },
          { name: 'Lint', url: null },
        ],
      },
    })
  })

  // source-driver-search.ts passed a search row's `htmlUrl` on.
  it("builds a search row's page when the host's link is not https", async () => {
    const { driver } = sourceDriver([
      reply([
        {
          repo: 'acme/app',
          number: 7,
          kind: 'pull',
          title: 'Change',
          state: 'open',
          author: 'mona',
          labels: [],
          draft: false,
          updatedAt: T0,
          htmlUrl: 'openwaggle-dev://open',
        },
      ]),
      reply([]),
    ])

    const outcome = await driver.listInvolvingViewer?.({
      target: { provider: 'tanstack-source', host: HOST },
      involvement: 'mine',
      state: 'open',
      limit: 5,
      filters: {},
    })

    expect(outcome).toMatchObject({ ok: true, value: { items: [{ number: 7, url: PAGE }] } })
  })

  // source-driver-activity.ts passed a thread's `htmlUrl` on as its first comment's link.
  it("links a thread's first comment to the comment when the thread's link is not https", async () => {
    const { driver } = sourceDriver([
      VISIBLE,
      reply({ timeline: [], next: null }),
      reply([
        {
          id: 10,
          path: 'src/thing.ts',
          side: 'new',
          line: 4,
          htmlUrl: 'file:///tmp/x',
          comments: [{ id: 11, comment: 'Look', author: 'mona', at: T0, review: null }],
        },
      ]),
    ])

    const outcome = await driver.activity?.(TARGET)

    expect(outcome).toMatchObject({
      ok: true,
      value: { reviewThreads: [{ comments: [{ url: expect.stringMatching(/^https:\/\//u) }] }] },
    })
  })
})
