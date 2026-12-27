import { describe, expect, it } from 'vitest'
import { json } from '../../github-api/__tests__/github-api-fake-server'
import { data, githubDriver, HEAD, REPOSITORY, summaryRow } from './github-driver-fixtures'

const TARGET = { repository: REPOSITORY }
const PULLS = 'https://api.github.com/repos/acme/app/pulls'

function created(overrides: object = {}) {
  return () =>
    json(
      {
        number: 9,
        title: 'Add the thing',
        html_url: 'https://github.com/acme/app/pull/9',
        state: 'open',
        draft: false,
        updated_at: '2027-01-01T10:00:00Z',
        user: { login: 'octo' },
        base: { ref: 'main' },
        head: { ref: 'feature/thing', sha: HEAD },
        ...overrides,
      },
      { status: 201 },
    )
}

function openRequests(...rows: object[]) {
  return data({
    repository: {
      pullRequests: { pageInfo: { hasNextPage: false, endCursor: null }, nodes: rows },
    },
  })
}

function alreadyExists() {
  return () =>
    json(
      {
        message: 'Validation Failed',
        errors: [{ message: 'A pull request already exists for acme:feature/thing.' }],
      },
      { status: 422 },
    )
}

function sent(request: { readonly body: string | null } | undefined) {
  return JSON.parse(request?.body ?? '{}')
}

describe('GitHub driver create', () => {
  it('opens a draft against the default branch with the write credential', async () => {
    const { driver, requests, asked } = githubDriver([
      data({ repository: { defaultBranchRef: { name: 'main' } } }),
      created({ draft: true }),
    ])

    const outcome = await driver.create?.(TARGET, {
      title: 'Add the thing',
      body: 'Why',
      headRef: 'feature/thing',
      draft: true,
    })

    expect(outcome).toMatchObject({
      ok: true,
      value: { number: 9, state: 'draft', baseRef: 'main', headCommit: HEAD },
    })
    expect(requests[1]).toMatchObject({ method: 'POST', url: PULLS })
    expect(sent(requests[1])).toEqual({
      title: 'Add the thing',
      head: 'feature/thing',
      base: 'main',
      body: 'Why',
      draft: true,
    })
    expect(asked.every((entry) => entry.operation === 'write')).toBe(true)
  })

  it("names a person's fork as owner:branch and sends no head_repo", async () => {
    const { driver, requests } = githubDriver([() => json({ type: 'User' }), created()])

    await driver.create?.(TARGET, {
      title: 'Add the thing',
      headRef: 'feature/thing',
      baseRef: 'main',
      headOwner: 'mona',
      headRepository: 'mona/app',
    })

    expect(requests[0]?.url).toBe('https://api.github.com/users/mona')
    expect(sent(requests[1])).toEqual({
      title: 'Add the thing',
      head: 'mona:feature/thing',
      base: 'main',
    })
  })

  it("names an organisation's fork with head_repo, which GitHub needs to tell its forks apart", async () => {
    const { driver, requests } = githubDriver([() => json({ type: 'Organization' }), created()])

    await driver.create?.(TARGET, {
      title: 'Add the thing',
      headRef: 'feature/thing',
      baseRef: 'main',
      headOwner: 'acme-labs',
      headRepository: 'acme-labs/app-fork',
    })

    expect(sent(requests[1])).toMatchObject({
      head: 'acme-labs:feature/thing',
      head_repo: 'app-fork',
    })
  })

  it('answers the open request when GitHub says one already exists for the head', async () => {
    const { driver } = githubDriver([
      alreadyExists(),
      openRequests(
        summaryRow({ number: 3, headRepositoryOwner: { login: 'someone-else' } }),
        summaryRow({ number: 7, headRepositoryOwner: { login: 'acme' } }),
      ),
    ])

    const outcome = await driver.create?.(TARGET, {
      title: 'Add the thing',
      headRef: 'feature/thing',
      baseRef: 'main',
    })

    expect(outcome).toMatchObject({
      ok: true,
      value: { number: 7, headRef: 'feature/thing' },
      notice: '#7 was already open for this branch, so no new one was opened.',
      foundAfter: 'refusal',
    })
  })

  // github-driver-create.ts `mayExist` took any `rejected` as "a pull request already exists".
  it("keeps a refusal that does not say the request exists, though the head's request is open", async () => {
    const { driver, requests } = githubDriver([
      () =>
        json(
          { message: 'Validation Failed', errors: [{ message: 'Base is protected' }] },
          { status: 422 },
        ),
      openRequests(summaryRow({ headRepositoryOwner: { login: 'acme' } })),
    ])

    const outcome = await driver.create?.(TARGET, {
      title: 'Add the thing',
      headRef: 'feature/thing',
      baseRef: 'main',
    })

    expect(outcome).toMatchObject({ ok: false, code: 'rejected' })
    expect(requests.filter((request) => request.url !== PULLS)).toHaveLength(0)
  })

  it('answers the request a create made when its answer was lost', async () => {
    const { driver, requests } = githubDriver([
      () => Promise.reject(new TypeError('fetch failed')),
      openRequests(summaryRow({ headRepositoryOwner: { login: 'acme' } })),
    ])

    const outcome = await driver.create?.(TARGET, {
      title: 'Add the thing',
      headRef: 'feature/thing',
      baseRef: 'main',
    })

    expect(outcome).toMatchObject({
      ok: true,
      value: { number: 7 },
      notice: expect.stringContaining('The answer to the create was lost'),
      foundAfter: 'lost-answer',
    })
    expect(requests.filter((request) => request.url === PULLS)).toHaveLength(1)
  })

  it("keeps GitHub's refusal when no open request has the head and base", async () => {
    const { driver } = githubDriver([
      alreadyExists(),
      openRequests(summaryRow({ baseRefName: 'release', headRepositoryOwner: { login: 'acme' } })),
    ])

    const outcome = await driver.create?.(TARGET, {
      title: 'Add the thing',
      headRef: 'feature/thing',
      baseRef: 'main',
    })

    expect(outcome).toMatchObject({ ok: false, code: 'rejected' })
    expect(outcome?.ok === false && outcome.message).toContain('already exists')
  })
})
