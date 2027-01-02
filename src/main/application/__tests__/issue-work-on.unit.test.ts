import { SessionId } from '@shared/types/brand'
import type { IssueProjectRepository } from '@shared/types/issue-page'
import { NO_ISSUE_CAPABILITIES } from '@shared/types/issue-tracker'
import { fromPartial } from '@total-typescript/shoehorn'
import * as Effect from 'effect/Effect'
import * as Layer from 'effect/Layer'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { LinkedIssueRepository } from '../../ports/linked-issue-repository'
import type { IssuePageBackend } from '../../services/source-control/issue-page-api'

const mocks = vi.hoisted(() => ({
  createNewWorktreeSession: vi.fn(),
  linkIssue: vi.fn(),
  projectIsRepository: vi.fn(),
}))

vi.mock('../new-worktree-session', () => ({
  createNewWorktreeSession: mocks.createNewWorktreeSession,
}))
vi.mock('../linked-issues', () => ({ linkIssue: mocks.linkIssue }))
vi.mock('../../services/git/change-request-work-on-branch', () => ({
  projectIsRepository: mocks.projectIsRepository,
}))

const URL = 'https://gitlab.example.test/acme/widgets/-/issues/12'
const SESSION = SessionId('session-9')

const detail = {
  tracker: 'gitlab',
  host: 'gitlab.example.test',
  repository: 'acme/widgets',
  number: 12,
  url: URL,
  title: 'Widgets overflow',
  state: 'open',
  stateReason: null,
  author: { login: 'mona', name: null, avatarUrl: null },
  assignees: [],
  labels: [],
  commentCount: 0,
  createdAt: '2026-01-01T00:00:00Z',
  updatedAt: '2026-01-02T00:00:00Z',
  closedAt: null,
  body: 'The grid overflows.',
  reactions: [],
  locked: false,
} as const

function backend(projects: readonly IssueProjectRepository[]) {
  const service = {
    forget: () => undefined,
    detail: () => Promise.resolve({ ok: true, value: detail }),
    capabilities: () => NO_ISSUE_CAPABILITIES,
    permissions: () => Promise.resolve({ ok: false, code: 'unknown', message: '' }),
  }
  const answered: IssuePageBackend = fromPartial({
    service: (run: (service: unknown) => Promise<unknown>) => run(service),
    projects: () => Promise.resolve(projects),
    trackerForHost: () => Promise.resolve('gitlab'),
  })
  return answered
}

const WIDGETS_PROJECT: IssueProjectRepository = {
  projectPath: '/work/widgets',
  tracker: 'gitlab',
  host: 'gitlab.example.test',
  repository: 'acme/widgets',
  canCreate: true,
}

async function workOn(projects: readonly IssueProjectRepository[]) {
  const { workOnIssue } = await import('../issue-work-on')
  return Effect.runPromise(
    workOnIssue({ url: URL }, backend(projects)).pipe(
      Effect.provide(Layer.succeed(LinkedIssueRepository, fromPartial({}))),
    ),
  )
}

describe('workOnIssue on the Host', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mocks.projectIsRepository.mockResolvedValue(true)
    mocks.createNewWorktreeSession.mockReturnValue(Effect.succeed(SESSION))
    mocks.linkIssue.mockReturnValue(Effect.succeed({ status: 'linked' }))
  })

  it('starts the Session in the project the Issues page matches, and links the issue as a person', async () => {
    await expect(workOn([WIDGETS_PROJECT])).resolves.toEqual({
      status: 'started',
      sessionId: SESSION,
      projectPath: '/work/widgets',
    })

    expect(mocks.createNewWorktreeSession).toHaveBeenCalledWith({
      projectPath: '/work/widgets',
      title: 'Issue #12 Widgets overflow',
    })
    expect(mocks.linkIssue).toHaveBeenCalledWith(SESSION, { url: URL }, 'person')
  })

  it('refuses not-a-project when no project has the repository, without creating anything', async () => {
    const result = await workOn([{ ...WIDGETS_PROJECT, repository: 'acme/gadgets' }])

    expect(result).toMatchObject({ status: 'refused', reason: 'not-a-project' })
    expect(mocks.createNewWorktreeSession).not.toHaveBeenCalled()
    expect(mocks.linkIssue).not.toHaveBeenCalled()
  })

  it('warns when the Host refuses the link', async () => {
    mocks.linkIssue.mockReturnValue(
      Effect.succeed({ status: 'refused', reason: 'limit-reached', message: 'Too many.' }),
    )

    await expect(workOn([WIDGETS_PROJECT])).resolves.toMatchObject({
      status: 'started',
      warning: expect.stringContaining('could not be linked'),
    })
  })

  it('refuses project-missing when the folder is no longer a repository', async () => {
    mocks.projectIsRepository.mockResolvedValue(false)

    await expect(workOn([WIDGETS_PROJECT])).resolves.toMatchObject({
      status: 'refused',
      reason: 'project-missing',
    })
    expect(mocks.createNewWorktreeSession).not.toHaveBeenCalled()
  })
})
