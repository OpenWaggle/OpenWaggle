import { SessionId } from '@shared/types/brand'
import { NO_ISSUE_CAPABILITIES, type IssueOutcome } from '@shared/types/issue-tracker'
import type { IssuePageDetail } from '@shared/types/issue-page'
import * as Effect from 'effect/Effect'
import { describe, expect, it } from 'vitest'
import {
  ISSUE_NOT_LINKED,
  type WorkOnIssueDependencies,
  workOnIssueWith,
} from '../issue-work-on-flow'
import type { NewWorktreeSession } from '../new-worktree-session'

const URL = 'https://gitlab.example.test/acme/widgets/-/issues/12'
const PROJECT = '/work/widgets'
const SESSION = SessionId('session-1')

function issuePage(projectPath: string | null, state: 'open' | 'closed' = 'open') {
  const page: IssuePageDetail = {
    detail: {
      tracker: 'gitlab',
      host: 'gitlab.example.test',
      repository: 'acme/widgets',
      number: 12,
      url: URL,
      title: 'Widgets overflow  ',
      state,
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
    },
    permissions: null,
    capabilities: NO_ISSUE_CAPABILITIES,
    projectPath,
  }
  return page
}

interface Calls {
  readonly created: NewWorktreeSession[]
  readonly linked: { readonly sessionId: string; readonly url: string }[]
}

function run(options: {
  readonly read?: IssueOutcome<IssuePageDetail>
  readonly isRepository?: boolean
  readonly link?: Effect.Effect<boolean, Error>
}) {
  const calls: Calls = { created: [], linked: [] }
  const dependencies: WorkOnIssueDependencies<Error, never> = {
    readDetail: () => {
      const read: IssueOutcome<IssuePageDetail> = options.read ?? {
        ok: true,
        value: issuePage(PROJECT),
      }
      return Effect.succeed(read)
    },
    projectIsRepository: () => Effect.succeed(options.isRepository ?? true),
    createSession: (input) => {
      calls.created.push(input)
      return Effect.succeed(SESSION)
    },
    link: (sessionId, url) => {
      calls.linked.push({ sessionId: String(sessionId), url })
      return options.link ?? Effect.succeed(true)
    },
  }
  return Effect.runPromise(workOnIssueWith(URL, dependencies)).then((result) => ({ result, calls }))
}

describe('Work on this for an issue', () => {
  it('starts a Session in the issue project on a worktree the project chooses, and links the issue', async () => {
    const { result, calls } = await run({})

    expect(result).toEqual({ status: 'started', sessionId: SESSION, projectPath: PROJECT })
    expect(calls.created).toEqual([{ projectPath: PROJECT, title: 'Issue #12 Widgets overflow' }])
    expect(calls.linked).toEqual([{ sessionId: 'session-1', url: URL }])
  })

  it('names the Session and not the branch: an issue has none to check out', async () => {
    const { calls } = await run({})

    expect(calls.created[0]).not.toHaveProperty('baseRef')
    expect(calls.created[0]).not.toHaveProperty('branch')
  })

  it('warns, and still answers started, when the link is refused', async () => {
    const { result } = await run({ link: Effect.succeed(false) })

    expect(result).toEqual({
      status: 'started',
      sessionId: SESSION,
      projectPath: PROJECT,
      warning: ISSUE_NOT_LINKED,
    })
  })

  it('warns when the link itself fails after the Session exists', async () => {
    const { result } = await run({ link: Effect.fail(new Error('database is locked')) })

    expect(result).toMatchObject({ status: 'started', warning: ISSUE_NOT_LINKED })
  })

  it('refuses not-a-project, naming the repository, and starts nothing', async () => {
    const { result, calls } = await run({ read: { ok: true, value: issuePage(null) } })

    expect(result).toMatchObject({ status: 'refused', reason: 'not-a-project' })
    expect(result.status === 'refused' ? result.message : '').toContain('acme/widgets')
    expect(calls.created).toEqual([])
    expect(calls.linked).toEqual([])
  })

  it('refuses project-missing when the project folder is no longer a repository', async () => {
    const { result, calls } = await run({ isRepository: false })

    expect(result).toMatchObject({ status: 'refused', reason: 'project-missing' })
    expect(result.status === 'refused' ? result.message : '').toContain(PROJECT)
    expect(calls.created).toEqual([])
  })

  it('refuses unsupported with the driver sentence when the host is not one OpenWaggle reads', async () => {
    const { result } = await run({
      read: {
        ok: false,
        code: 'unsupported',
        message: 'OpenWaggle does not know which issue tracker serves gitlab.example.test.',
      },
    })

    expect(result).toEqual({
      status: 'refused',
      reason: 'unsupported',
      message: 'OpenWaggle does not know which issue tracker serves gitlab.example.test.',
    })
  })

  it('refuses fetch-failed when the issue could not be read', async () => {
    const { result, calls } = await run({
      read: { ok: false, code: 'unknown', message: 'The host did not answer.' },
    })

    expect(result).toMatchObject({ status: 'refused', reason: 'fetch-failed' })
    expect(calls.created).toEqual([])
  })

  it('works on a closed issue: its state is the person to judge', async () => {
    const { result } = await run({ read: { ok: true, value: issuePage(PROJECT, 'closed') } })

    expect(result.status).toBe('started')
  })
})
