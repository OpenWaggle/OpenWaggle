import { describe, expect, it, vi } from 'vitest'
import {
  detail,
  ok,
} from '../../../../services/source-control/__tests__/change-request-service-fixtures'
import {
  GITHUB_REPOSITORY,
  messagesOf,
  parsed,
  pullRequestToolsHarness,
  scopeOf,
} from './pull-request-tools.test-harness'

const CREATES = { create: true, draftRequests: true }

describe('pull_request_create', () => {
  // A capability test that gave both flags could not tell which one the draft read.
  it('refuses a draft where the provider creates requests but not drafts', async () => {
    const create = vi.fn(async () => ok(detail()))
    const { run, authorize } = pullRequestToolsHarness({
      driver: { create },
      capabilities: { create: true, draftRequests: false },
    })

    const draft = await run('pull_request_create', { title: 'Fix', draft: true })

    expect(draft).toMatchObject({
      isError: true,
      text: 'OpenWaggle cannot create draft pull requests on github.com: GitHub does not offer it.',
    })
    expect(authorize).not.toHaveBeenCalled()
    expect(create).not.toHaveBeenCalled()

    const ready = await run('pull_request_create', { title: 'Fix' })

    expect(ready.isError).toBe(false)
    expect(create).toHaveBeenCalledTimes(1)
  })

  it('asks under a grant keyed by the target repository', async () => {
    const { run, authorize } = pullRequestToolsHarness({
      driver: { create: vi.fn(async () => ok(detail())) },
      capabilities: CREATES,
    })

    await run('pull_request_create', { title: 'Fix', base: 'release', body: 'Why' })

    expect(scopeOf(authorize)).toEqual([
      expect.objectContaining({
        requesterId: 'openwaggle:pull-requests',
        resource: 'create:github.com/acme/app',
      }),
    ])
    expect(messagesOf(authorize)).toEqual([
      'The agent wants to open a pull request in acme/app from fix into release, titled "Fix":\n\nWhy',
    ])
  })

  // pull-request-tool-create.ts answered `created` for a request the host had open already.
  it('says a request was already open, so the agent does not report one it opened', async () => {
    const notice = '#7 was already open for this branch, so no new one was opened.'
    const { run } = pullRequestToolsHarness({
      driver: {
        create: vi.fn(async () => ({ ...ok(detail()), notice, foundAfter: 'refusal' as const })),
      },
      capabilities: CREATES,
    })

    const result = await run('pull_request_create', { title: 'Fix' })

    expect(parsed(result)).toMatchObject({ created: { number: 7 }, alreadyOpen: true, notice })
  })

  // pull-request-tool-create.ts set alreadyOpen for any notice, a lost answer's included, though
  // the request it found may be this create's own.
  it('says a request found after a lost answer may be its own, not that it was open', async () => {
    const notice = 'The answer to the create was lost, and #7 is open for this branch.'
    const { run } = pullRequestToolsHarness({
      driver: {
        create: vi.fn(async () => ({
          ...ok(detail()),
          notice,
          foundAfter: 'lost-answer' as const,
        })),
      },
      capabilities: CREATES,
    })

    const answer = parsed(await run('pull_request_create', { title: 'Fix' }))

    expect(answer).toMatchObject({ maybeOpenedByThisCall: true, notice })
    expect(answer).not.toHaveProperty('alreadyOpen')
  })

  it('needs head when the working tree is on no branch', async () => {
    const create = vi.fn(async () => ok(detail()))
    const { run, authorize } = pullRequestToolsHarness({
      branch: null,
      driver: { create },
      capabilities: CREATES,
    })

    const refused = await run('pull_request_create', { title: 'Fix' })

    expect(refused).toMatchObject({
      isError: true,
      text: "This Session's working tree is not on a branch: name the pushed branch with head.",
    })
    expect(authorize).not.toHaveBeenCalled()
    expect(create).not.toHaveBeenCalled()

    await run('pull_request_create', { title: 'Fix', head: 'pushed' })

    expect(create).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({ headRef: 'pushed' }),
    )
  })
})

describe('pull_request_create into another repository', () => {
  it("opens a fork's request in the parent with the remote's branch as head", async () => {
    const create = vi.fn(async () => ok(detail()))
    const { run, authorize } = pullRequestToolsHarness({
      driver: { create },
      capabilities: CREATES,
    })

    const result = await run('pull_request_create', { title: 'Fix', repository: 'upstream/app' })

    expect(parsed(result)).toMatchObject({ created: { number: 7 }, linkedToSession: true })
    expect(create).toHaveBeenCalledWith(
      { repository: { ...GITHUB_REPOSITORY, owner: 'upstream' }, workingPath: expect.any(String) },
      expect.objectContaining({
        headRef: 'fix',
        headOwner: 'acme',
        headRepository: 'acme/app',
        targetRepository: { ...GITHUB_REPOSITORY, owner: 'upstream' },
      }),
    )
    expect(messagesOf(authorize)).toEqual([
      'The agent wants to open a pull request in upstream/app from acme/app:fix, titled "Fix".',
    ])
    expect(scopeOf(authorize).map((key) => key?.resource)).toEqual([
      'create:github.com/upstream/app',
    ])
  })

  // Regression: GitHub names a head outside the target by owner alone, so the request looked for
  // the branch in acme/other.
  it('refuses a GitHub request between two repositories of one owner before asking', async () => {
    const create = vi.fn(async () => ok(detail()))
    const { run, authorize } = pullRequestToolsHarness({
      driver: { create },
      capabilities: CREATES,
    })

    const result = await run('pull_request_create', { title: 'Fix', repository: 'acme/other' })

    expect(result).toMatchObject({
      isError: true,
      details: { code: 'unsupported' },
      text: 'acme/app and acme/other have one owner, and OpenWaggle cannot open a request across two repositories of one owner from here. Nothing was created; the user can open it on github.com.',
    })
    // An owner's name reads the same in any case.
    const otherCase = await run('pull_request_create', { title: 'Fix', repository: 'ACME/other' })
    expect(otherCase).toMatchObject({ isError: true, details: { code: 'unsupported' } })
    expect(authorize).not.toHaveBeenCalled()
    expect(create).not.toHaveBeenCalled()
  })

  it('opens a GitLab request from the remote project into another of its owner', async () => {
    const gitlab = { ...GITHUB_REPOSITORY, provider: 'gitlab', host: 'gitlab.com' } as const
    const create = vi.fn(async () => ok(detail()))
    const { run, authorize } = pullRequestToolsHarness({
      sessionRepository: gitlab,
      driver: { id: 'gitlab', create },
      capabilities: CREATES,
    })

    const result = await run('pull_request_create', { title: 'Fix', repository: 'acme/other' })

    expect(result.isError).toBe(false)
    expect(create).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({
        headRef: 'fix',
        headOwner: 'acme',
        headRepository: 'acme/app',
        targetRepository: { ...gitlab, repository: 'other' },
      }),
    )
    expect(messagesOf(authorize)).toEqual([
      'The agent wants to open a merge request in gitlab.com/acme/other from acme/app:fix, titled "Fix".',
    ])
  })

  // pull-request-tool-target.ts, namedRepository: the refusal did not say which character.
  // namedRepository refused TanStack Source's own `@owner/name`.
  it('reads @acme/app as TanStack Source writes it', async () => {
    const create = vi.fn(async () => ok(detail()))
    const { run } = pullRequestToolsHarness({ driver: { create }, capabilities: CREATES })

    const result = await run('pull_request_create', { title: 'Fix', repository: '@acme/app' })

    expect(result.isError).toBe(false)
    expect(create).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({ targetRepository: GITHUB_REPOSITORY }),
    )
  })

  it.each([
    ['own/er#1', '"#"'],
    ['own/er@abc', '"@"'],
    ['own/er?x', '"?"'],
    ['own/er%23', '"%"'],
    ['own/e r', '" "'],
    ['o\twn/er', '"\\t"'],
  ])(
    'refuses %s, whose name an approval key would read as syntax, and names %s',
    async (repository, held) => {
      const create = vi.fn(async () => ok(detail()))
      const { run, authorize } = pullRequestToolsHarness({
        driver: { create },
        capabilities: CREATES,
      })

      const result = await run('pull_request_create', { title: 'Fix', repository })

      expect(result).toMatchObject({
        isError: true,
        text: `repository must be "owner/name"; "${repository}" is not: a name cannot hold ${held}.`,
      })
      expect(authorize).not.toHaveBeenCalled()
      expect(create).not.toHaveBeenCalled()
    },
  )
})
