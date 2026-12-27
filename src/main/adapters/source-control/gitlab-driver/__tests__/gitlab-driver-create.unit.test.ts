import { describe, expect, it } from 'vitest'
import { createGitlabChangeRequests } from '../gitlab-change-request-driver'
import {
  bodyOf,
  data,
  fakeGlab,
  type GlabReply,
  HEAD,
  HOST,
  http,
  methodOf,
  pathOf,
  PROJECT,
  ranWithout,
  REPOSITORY,
  summaryNode,
} from './gitlab-driver-fixtures'

function gitlab(replies: readonly GlabReply[]) {
  const fake = fakeGlab(replies)
  return { ...fake, driver: createGitlabChangeRequests({ glab: fake.glab }).driver }
}

const TARGET = { repository: REPOSITORY }

/** GitLab's 409 for a source branch with an open merge request (lib/api/helpers). */
const CONFLICT = http(409, {
  message: ['Another open merge request already exists for this source branch: !7'],
})

/** The branch read after a failed create: !7, open, from this project, into `base`. */
function branchRequests(base: string, from = 'acme/platform/app') {
  const row = {
    ...summaryNode({ iid: '7', targetBranch: base, sourceBranch: 'feature/thing' }),
    sourceProject: { fullPath: from },
    sourceProjectId: from === 'acme/platform/app' ? 11 : 12,
  }
  return data({
    project: { id: 'gid://gitlab/Project/11', open: { nodes: [row] }, latest: { nodes: [row] } },
  })
}

const targetProject = data({
  project: { id: 'gid://gitlab/Project/11', repository: { rootRef: 'main' } },
})

function created(overrides: object = {}) {
  return http(201, {
    iid: 8,
    title: 'Draft: Add the thing',
    web_url: `https://${HOST}/acme/platform/app/-/merge_requests/8`,
    state: 'opened',
    draft: true,
    source_branch: 'feature/thing',
    target_branch: 'main',
    target_project_id: 11,
    sha: HEAD,
    updated_at: '2027-01-01T10:00:00Z',
    author: { username: 'mona' },
    ...overrides,
  })
}

describe('GitLab create', () => {
  it('opens a draft into the default branch when no base is given', async () => {
    const { driver, calls } = gitlab([targetProject, created()])
    const summary = await driver.create?.(TARGET, {
      headRef: 'feature/thing',
      title: 'Add the thing',
      body: 'Why',
      draft: true,
    })
    expect(summary).toEqual({
      ok: true,
      value: {
        repository: REPOSITORY,
        number: 8,
        title: 'Add the thing',
        url: `https://${HOST}/acme/platform/app/-/merge_requests/8`,
        baseRef: 'main',
        headRef: 'feature/thing',
        state: 'draft',
        headCommit: HEAD,
        author: 'mona',
        reviewDecision: 'unknown',
        mergeability: 'unknown',
        checksState: 'unknown',
        updatedAt: '2027-01-01T10:00:00Z',
      },
    })
    expect([methodOf(calls[1]), pathOf(calls[1]), bodyOf(calls[1])]).toEqual([
      'POST',
      `${PROJECT}/merge_requests`,
      {
        source_branch: 'feature/thing',
        target_branch: 'main',
        target_project_id: 11,
        title: 'Draft: Add the thing',
        description: 'Why',
      },
    ])
  })

  it('opens from a fork in the fork, aimed at the target project', async () => {
    const { driver, calls } = gitlab([targetProject, created({ title: 'Draft: x' })])
    await driver.create?.(TARGET, {
      headRef: 'feature/thing',
      headRepository: 'someone/app',
      baseRef: 'release',
      title: 'Draft: x',
      draft: true,
    })
    expect(pathOf(calls[1])).toBe('projects/someone%2Fapp/merge_requests')
    expect(bodyOf(calls[1])).toMatchObject({
      target_branch: 'release',
      title: 'Draft: x',
      target_project_id: 11,
    })
  })

  it('refuses a project other than the one approved, before any call', async () => {
    const { driver, calls } = gitlab([])
    const refused = await driver.create?.(TARGET, {
      headRef: 'feature/thing',
      title: 'x',
      targetRepository: { ...REPOSITORY, owner: 'elsewhere' },
    })
    expect(refused).toMatchObject({ ok: false, code: 'invalid-target' })
    expect(calls).toHaveLength(0)
  })

  it('refuses an answer for another project', async () => {
    const { driver } = gitlab([targetProject, created({ target_project_id: 99 })])
    expect(await driver.create?.(TARGET, { headRef: 'feature/thing', title: 'x' })).toMatchObject({
      ok: false,
      code: 'invalid-target',
    })
  })

  it('existingRequest answers the open request GitLab says exists, with a notice', async () => {
    const { driver, calls } = gitlab([targetProject, CONFLICT, branchRequests('main')])
    const answer = await driver.create?.(TARGET, { headRef: 'feature/thing', title: 'x' })
    expect(answer).toMatchObject({
      ok: true,
      value: { number: 7, baseRef: 'main' },
      notice: '!7 was already open for this branch, so no new one was opened.',
      foundAfter: 'refusal',
    })
    expect(calls).toHaveLength(3)
  })

  it('existingRequest says a lost answer may have opened the request it finds', async () => {
    const lost = ranWithout('net/http: timeout awaiting response headers')
    const { driver } = gitlab([targetProject, lost, branchRequests('main')])
    expect(await driver.create?.(TARGET, { headRef: 'feature/thing', title: 'x' })).toMatchObject({
      ok: true,
      notice:
        'The answer to the create was lost, and !7 is open for this branch, already or from this create.',
      foundAfter: 'lost-answer',
    })
  })

  it("existingRequest finds a fork's open request by the fork's path", async () => {
    const fork = { headRef: 'feature/thing', headRepository: 'someone/app', title: 'x' }
    const { driver } = gitlab([targetProject, CONFLICT, branchRequests('main', 'someone/app')])
    expect(await driver.create?.(TARGET, fork)).toMatchObject({ ok: true, value: { number: 7 } })
  })

  it('existingRequest keeps the failure when the open request has another base', async () => {
    const { driver } = gitlab([targetProject, CONFLICT, branchRequests('release')])
    expect(await driver.create?.(TARGET, { headRef: 'feature/thing', title: 'x' })).toMatchObject({
      ok: false,
      code: 'rejected',
      message: 'Another open merge request already exists for this source branch: !7',
    })
  })

  it('existingRequest reads nothing after a refusal that opened nothing', async () => {
    const { driver, calls } = gitlab([
      targetProject,
      http(422, { message: { title: ['is too long'] } }),
    ])
    expect(await driver.create?.(TARGET, { headRef: 'feature/thing', title: 'x' })).toMatchObject({
      ok: false,
      message: 'title is too long',
    })
    expect(calls).toHaveLength(2)
  })
})
