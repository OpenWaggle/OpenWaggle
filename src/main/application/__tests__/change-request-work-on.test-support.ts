import { execFile } from 'node:child_process'
import { writeFile } from 'node:fs/promises'
import path from 'node:path'
import { promisify } from 'node:util'
import { SessionId } from '@shared/types/brand'
import { NO_CHANGE_REQUEST_CAPABILITIES } from '@shared/types/change-request-driver'
import type { ChangeRequestPageDetail } from '@shared/types/change-request-page'
import * as Effect from 'effect/Effect'
import { detail, ok } from '../../services/source-control/__tests__/change-request-service-fixtures'
import { temporaryTestDirectory } from '../../test-support/temporary-test-directory'
import {
  type LinkedRequest,
  type NewChangeRequestSession,
  workOnChangeRequestWith,
} from '../change-request-work-on-flow'

/* Real Git for Work on this: a bare origin with requests, and a project that clones it. */

const execFileAsync = promisify(execFile)

export async function git(cwd: string, args: readonly string[]) {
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
export async function repositories() {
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

export const SAME_REPOSITORY = {
  url: 'https://github.com/acme/app/pull/7',
  number: 7,
  headRef: 'feature',
}
export const FORK = { url: 'https://github.com/acme/app/pull/8', number: 8, headRef: 'patch' }

export function page(
  projectPath: string | null,
  request: typeof SAME_REPOSITORY & {
    readonly title?: string
    readonly crossRepository?: boolean
  },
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

export interface WorkOnFakes {
  readonly nameWorktreeBranch?: () => Effect.Effect<boolean, Error>
  readonly link?: () => Effect.Effect<boolean, Error>
  /** Sessions of the project before the call: on a branch, linking the request or not. */
  readonly existing?: readonly { readonly branch: string; readonly linked: boolean }[]
}

interface FakeSession {
  readonly sessionId: SessionId
  /** Null until the worktree is named, as a pending worktree is. */
  branch: string | null
  linked: boolean
}

/**
 * Work on this against real Git, with the Host's steps faked: a created Session is found again by
 * the next call (as the Host's lookup finds a Session on the branch, or on a linked-only branch
 * once it links the request), and each is numbered.
 */
export function workOnWith(read: ChangeRequestPageDetail, fakes: WorkOnFakes = {}) {
  const created: NewChangeRequestSession[] = []
  const links: LinkedRequest[] = []
  const sessions: FakeSession[] = (fakes.existing ?? []).map((session, index) => ({
    ...session,
    sessionId: SessionId(`existing-session-${String(index + 1)}`),
  }))
  /** One call, at `url` when the window spells the request's address otherwise. */
  const call = (url: string = read.detail.url) =>
    Effect.runPromise(
      workOnChangeRequestWith(url, {
        readDetail: () => Effect.succeed(ok(read)),
        remoteName: () => Effect.succeed('origin'),
        startedSession: ({ branches, linkedBranches }) =>
          Effect.sync(() => {
            const found = sessions.find(({ branch, linked }) =>
              branch === null
                ? linked
                : branches.includes(branch) || (linked && linkedBranches.includes(branch)),
            )
            return found === undefined ? null : { sessionId: found.sessionId, branch: found.branch }
          }),
        createSession: (input) =>
          Effect.sync(() => {
            created.push(input)
            const sessionId = SessionId(`work-on-session-${String(created.length)}`)
            sessions.push({ sessionId, branch: null, linked: false })
            return sessionId
          }),
        nameWorktreeBranch: (sessionId, branch) =>
          (fakes.nameWorktreeBranch ?? (() => Effect.succeed(true)))().pipe(
            Effect.tap((named) =>
              Effect.sync(() => {
                const session = sessions.find((entry) => entry.sessionId === sessionId)
                if (session !== undefined && named) session.branch = branch
              }),
            ),
          ),
        link: (sessionId, request) =>
          (fakes.link ?? (() => Effect.succeed(true)))().pipe(
            Effect.tap((linked) =>
              Effect.sync(() => {
                links.push(request)
                const session = sessions.find((entry) => entry.sessionId === sessionId)
                if (session !== undefined && linked) session.linked = true
              }),
            ),
          ),
      }),
    )
  return { call, created, links }
}

export function workOn(read: ChangeRequestPageDetail) {
  const { call, created, links } = workOnWith(read)
  return { run: call(), created, links }
}
