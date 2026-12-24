import { execFile } from 'node:child_process'
import { writeFile } from 'node:fs/promises'
import path from 'node:path'
import { promisify } from 'node:util'
import { SESSION_TITLE_MAX_LENGTH } from '@shared/session-title'
import { SessionId } from '@shared/types/brand'
import { NO_CHANGE_REQUEST_CAPABILITIES } from '@shared/types/change-request-driver'
import type { ChangeRequestPageDetail } from '@shared/types/change-request-page'
import * as Effect from 'effect/Effect'
import { describe, expect, it, vi } from 'vitest'
import { createGitWorktree } from '../../adapters/git/worktree'
import { startProcessHolding } from '../../services/git/__tests__/mutation-lock-other-process.test-support'
import { detail, ok } from '../../services/source-control/__tests__/change-request-service-fixtures'
import { temporaryTestDirectory } from '../../test-support/temporary-test-directory'
import { isRequestHeadBranch, readCheckoutBranch } from '../change-request-linked-session-branch'
import {
  type LinkedRequest,
  type NewChangeRequestSession,
  workOnChangeRequestWith,
} from '../change-request-work-on-flow'

const execFileAsync = promisify(execFile)

// A second's wait for another process's lock here, so the held-lock case does not wait minutes.
vi.mock('../../services/git/git-mutation-bounds', async (importOriginal) => {
  const real = await importOriginal<typeof import('../../services/git/git-mutation-bounds')>()
  return { ...real, GIT_LOCAL_MUTATION_WAIT_LIMIT_MS: 1000 }
})

async function git(cwd: string, args: readonly string[]) {
  const { stdout } = await execFileAsync('git', [...args], { cwd })
  return stdout.trim()
}

async function commit(cwd: string, file: string, message: string) {
  await writeFile(path.join(cwd, file), `${message}\n`)
  await git(cwd, ['add', '--all'])
  await git(cwd, ['commit', '-m', message])
  return git(cwd, ['rev-parse', 'HEAD'])
}

/**
 * A bare `origin` with `main`, a same-repository request #7 on `feature`, a fork's request #8 that
 * only `refs/pull/8/head` holds, and an unrelated `patch` branch named as the fork's head; then
 * the project, a clone of it.
 */
async function repositories() {
  const root = await temporaryTestDirectory('ow-work-on-')
  const origin = path.join(root, 'origin.git')
  const author = path.join(root, 'author')
  await git(root, ['init', '--bare', '--initial-branch=main', origin])
  await git(root, ['init', '--initial-branch=main', author])
  await git(author, ['config', 'user.name', 'OpenWaggle Test'])
  await git(author, ['config', 'user.email', 'openwaggle@example.test'])
  await git(author, ['remote', 'add', 'origin', origin])
  const main = await commit(author, 'seed.txt', 'seed')
  await git(author, ['checkout', '-b', 'feature'])
  const feature = await commit(author, 'feature.txt', 'feature')
  await git(author, ['checkout', '-b', 'fork-work', 'main'])
  const fork = await commit(author, 'fork.txt', 'fork')
  await git(author, ['checkout', '-b', 'patch', 'main'])
  await commit(author, 'patch.txt', 'unrelated patch')
  await git(author, ['push', 'origin', 'main', 'feature', 'patch'])
  await git(author, ['push', 'origin', 'feature:refs/pull/7/head', 'fork-work:refs/pull/8/head'])
  const project = path.join(root, 'project')
  await git(root, ['clone', origin, project])
  await git(project, ['config', 'user.name', 'OpenWaggle Test'])
  await git(project, ['config', 'user.email', 'openwaggle@example.test'])
  return { root, project, main, feature, fork }
}

const SAME_REPOSITORY = { url: 'https://github.com/acme/app/pull/7', number: 7, headRef: 'feature' }
const FORK = { url: 'https://github.com/acme/app/pull/8', number: 8, headRef: 'patch' }

function page(
  projectPath: string | null,
  request: typeof SAME_REPOSITORY & { readonly title?: string },
  state: 'open' | 'merged' = 'open',
) {
  const value: ChangeRequestPageDetail = {
    detail: detail({ ...request, reference: String(request.number), state }),
    permissions: null,
    capabilities: NO_CHANGE_REQUEST_CAPABILITIES,
    projectPath,
  }
  return value
}

function workOn(read: ChangeRequestPageDetail) {
  const created: NewChangeRequestSession[] = []
  const links: LinkedRequest[] = []
  const run = Effect.runPromise(
    workOnChangeRequestWith(read.detail.url, {
      readDetail: () => Effect.succeed(ok(read)),
      remoteName: () => Effect.succeed('origin'),
      createSession: (input) =>
        Effect.sync(() => {
          created.push(input)
          return SessionId('work-on-session')
        }),
      link: (_sessionId, request) => Effect.sync(() => void links.push(request)),
    }),
  )
  return { run, created, links }
}

describe('workOnChangeRequestWith against real Git', () => {
  it("starts a Session on the request's own branch, which tracks it on origin", async () => {
    const { root, project, feature } = await repositories()
    const { run, created, links } = workOn(page(project, SAME_REPOSITORY))

    expect(await run).toEqual({
      status: 'started',
      sessionId: 'work-on-session',
      projectPath: project,
      branch: 'feature',
      pushesToRequest: true,
    })
    expect(created).toEqual([
      { projectPath: project, title: '#7 Fix', branch: 'feature', baseRef: 'origin/feature' },
    ])
    expect(links).toEqual([
      { url: SAME_REPOSITORY.url, title: 'Fix', headRef: 'feature', baseRef: 'main' },
    ])
    expect(await git(project, ['rev-parse', 'feature'])).toBe(feature)
    expect(await git(project, ['rev-parse', '--abbrev-ref', 'feature@{upstream}'])).toBe(
      'origin/feature',
    )
    expect(await git(project, ['symbolic-ref', '--short', 'HEAD'])).toBe('main')

    // The Session's first Run births its worktree on that branch, as birth calls this.
    const worktree = path.join(root, 'session-worktree')
    const born = await createGitWorktree(project, {
      path: worktree,
      branch: 'feature',
      baseRef: 'origin/feature',
    })
    expect(born.ok).toBe(true)
    // "Open in Changes" (story 33): the worktree is on the head; the project's checkout is not.
    const head = { provider: 'github', number: 7, headRef: 'feature' }
    expect(isRequestHeadBranch(await readCheckoutBranch(worktree), head)).toBe(true)
    expect(isRequestHeadBranch(await readCheckoutBranch(project), head)).toBe(false)
    expect(await readCheckoutBranch(path.join(root, 'gone'))).toBeNull()
  })

  it("gives a fork's head a branch of its own that tracks nothing", async () => {
    const { root, project, fork } = await repositories()
    const { run, created } = workOn(page(project, { ...FORK, title: `  ${'Long '.repeat(200)}` }))

    expect(await run).toMatchObject({
      status: 'started',
      branch: 'pr-8-patch',
      pushesToRequest: false,
    })
    // origin's unrelated `patch` branch is neither checked out nor tracked.
    expect(await git(project, ['rev-parse', 'pr-8-patch'])).toBe(fork)
    await expect(git(project, ['config', 'branch.pr-8-patch.remote'])).rejects.toThrow()
    expect(created[0]?.baseRef).toBe('refs/openwaggle/change-requests/8')
    // The Session is named after the request, cut at the longest title a Session takes.
    expect(created[0]?.title).toBe(`#8 ${'Long '.repeat(200)}`.slice(0, SESSION_TITLE_MAX_LENGTH))
    const worktree = path.join(root, 'fork-worktree')
    await git(project, ['worktree', 'add', worktree, 'pr-8-patch'])
    const head = { provider: 'github', number: 8, headRef: 'patch' }
    expect(isRequestHeadBranch(await readCheckoutBranch(worktree), head)).toBe(true)
  })

  it('refuses a branch another worktree has checked out', async () => {
    const { root, project } = await repositories()
    const other = path.join(root, 'other')
    await git(project, ['worktree', 'add', '-b', 'feature', other, 'origin/feature'])
    const { run, created } = workOn(page(project, SAME_REPOSITORY))

    const result = await run
    expect(result).toMatchObject({ status: 'refused', reason: 'branch-checked-out' })
    expect(result.status === 'refused' && result.message).toContain(
      'Check out the branch in its own folder, or remove the other worktree first.',
    )
    expect(created).toEqual([])
  })

  // change-request-work-on-branch.ts took the lock with runWithGitMutationLocks inside
  // Effect.promise, so a lock another process kept became a defect.
  it('refuses as repository-busy while another OpenWaggle process keeps the lock', async () => {
    const { project } = await repositories()
    const holder = await startProcessHolding(path.join(project, '.git'))
    try {
      const { run, created } = workOn(page(project, SAME_REPOSITORY))

      const result = await run
      expect(result).toMatchObject({ status: 'refused', reason: 'repository-busy' })
      expect(result.status === 'refused' && result.message).toContain(
        `Another OpenWaggle process (number ${String(holder.pid)})`,
      )
      expect(created).toEqual([])
    } finally {
      holder.child.kill('SIGKILL')
    }
  })

  it("refuses the branch the project's own folder has checked out", async () => {
    const { project } = await repositories()
    await git(project, ['checkout', 'feature'])
    const { run, created } = workOn(page(project, SAME_REPOSITORY))

    expect(await run).toMatchObject({ status: 'refused', reason: 'branch-checked-out' })
    expect(created).toEqual([])
  })

  it("refuses a local branch with commits the request's head lacks", async () => {
    const { project, main } = await repositories()
    const tree = await git(project, ['rev-parse', `${main}^{tree}`])
    const local = await git(project, ['commit-tree', tree, '-p', main, '-m', 'local only'])
    await git(project, ['branch', 'feature', local])
    const { run, created } = workOn(page(project, SAME_REPOSITORY))

    expect(await run).toMatchObject({ status: 'refused', reason: 'branch-diverged' })
    expect(await git(project, ['rev-parse', 'feature'])).toBe(local)
    expect(created).toEqual([])
  })

  it('moves a local branch the head contains forward to the head', async () => {
    const { project, main, feature } = await repositories()
    await git(project, ['branch', 'feature', main])
    const { run } = workOn(page(project, SAME_REPOSITORY))

    expect(await run).toMatchObject({ status: 'started', branch: 'feature' })
    expect(await git(project, ['rev-parse', 'feature'])).toBe(feature)
  })

  it('refuses a request no project here holds, a missing folder and a merged request', async () => {
    const { root, project } = await repositories()
    const noProject = workOn(page(null, SAME_REPOSITORY))
    const missing = workOn(page(path.join(root, 'gone'), SAME_REPOSITORY))
    const merged = workOn(page(project, SAME_REPOSITORY, 'merged'))

    expect(await noProject.run).toMatchObject({ status: 'refused', reason: 'not-a-project' })
    expect(await missing.run).toMatchObject({ status: 'refused', reason: 'project-missing' })
    expect(await merged.run).toMatchObject({ status: 'refused', reason: 'request-closed' })
    expect([noProject, missing, merged].flatMap((attempt) => attempt.created)).toEqual([])
  })
})
