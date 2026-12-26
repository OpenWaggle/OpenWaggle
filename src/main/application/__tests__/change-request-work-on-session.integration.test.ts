import * as Effect from 'effect/Effect'
import { describe, expect, it } from 'vitest'
import {
  page,
  repositories,
  SAME_REPOSITORY,
  workOnWith,
} from './change-request-work-on.test-support'

/*
 * What Work on this answers once its Session exists (#743): change-request-work-on.ts failed the
 * call when the worktree could not be named or the link failed, leaving the Session behind, and
 * made a new Session for every call, so a double click made two on one branch.
 */

describe('Work on this once its Session exists', () => {
  it('answers started, saying once that its worktree is not on the branch', async () => {
    const { project } = await repositories()
    const { call, created } = workOnWith(page(project, SAME_REPOSITORY), {
      nameWorktreeBranch: () => Effect.succeed(false),
    })

    expect(await call()).toEqual({
      status: 'started',
      sessionId: 'work-on-session-1',
      projectPath: project,
      branch: 'feature',
      pushesToRequest: true,
      warning:
        "The Session's worktree could not be put on feature, so its first Run starts on a branch of its own; check out feature there.",
    })
    expect(created).toHaveLength(1)
  })

  it('answers started, saying the request is not linked, when the link fails', async () => {
    const { project } = await repositories()
    const { call } = workOnWith(page(project, SAME_REPOSITORY), {
      link: () => Effect.fail(new Error('The database is closed.')),
    })

    expect(await call()).toMatchObject({
      status: 'started',
      sessionId: 'work-on-session-1',
      warning:
        'The request could not be linked to it, so link it from the Session to watch it there.',
    })
  })

  it('answers two calls at once with one Session, linked again for the second', async () => {
    const { project } = await repositories()
    const { call, created, links } = workOnWith(page(project, SAME_REPOSITORY))

    const [first, second] = await Promise.all([call(), call()])

    expect(created).toHaveLength(1)
    expect(second).toEqual(first)
    expect(first).toMatchObject({ status: 'started', sessionId: 'work-on-session-1' })
    expect(links).toHaveLength(2)
  })

  // A failed naming leaves the worktree on its born name, `ow/session-<workspace>`; the flow read
  // a null branch (change-request-work-on-started.ts `found.branch === null`), which never comes,
  // so the retry made a second Session.
  it('names the worktree of the Session a failed call started, instead of starting another', async () => {
    const { project } = await repositories()
    const naming = [false, true]
    const { call, created } = workOnWith(page(project, SAME_REPOSITORY), {
      nameWorktreeBranch: () => Effect.succeed(naming.shift() ?? true),
    })

    await call()
    const retry = await call()

    expect(created).toHaveLength(1)
    expect(retry).toEqual({
      status: 'started',
      sessionId: 'work-on-session-1',
      projectPath: project,
      branch: 'feature',
      pushesToRequest: true,
    })
  })

  // Accepted in ADR 0108: the person linked their own Session, never run, to this request.
  it("puts a pending Session the person linked on the request's branch", async () => {
    const { project } = await repositories()
    const { call, created } = workOnWith(page(project, SAME_REPOSITORY), {
      existing: [{ linked: false }, { linked: true }],
    })

    expect(await call()).toEqual({
      status: 'started',
      sessionId: 'existing-session-2',
      projectPath: project,
      branch: 'feature',
      pushesToRequest: true,
    })
    expect(created).toEqual([])
  })

  // change-request-work-on-flow.ts keyed its one-at-a-time queue by the raw URL.
  it('answers two spellings of one address at once with one Session', async () => {
    const { project } = await repositories()
    const { call, created } = workOnWith(page(project, SAME_REPOSITORY))

    const [first, second] = await Promise.all([
      call(),
      call('https://GitHub.com/Acme/App/pull/7/?tab=files'),
    ])

    expect(created).toHaveLength(1)
    expect(second).toEqual(first)
  })
})
