import type { SessionId } from '@shared/types/brand'
import type { ChangeRequestOutcome } from '@shared/types/change-request-driver'
import type { ChangeRequestPageDetail } from '@shared/types/change-request-page'
import type {
  WorkOnChangeRequestRefusal,
  WorkOnChangeRequestResult,
} from '@shared/types/change-request-work-on'
import * as Effect from 'effect/Effect'
import { boundGeneratedSessionTitle } from '@shared/session-title'
import {
  prepareChangeRequestBranch,
  projectIsRepository,
} from '../services/git/change-request-work-on-branch'

/*
 * "Work on this" (issue #702 story 44, ADR 0108): a new Session in the request's project whose
 * managed worktree is born on the request's branch, with the request linked to it by the person.
 * The steps that need the Host (the detail read, the remote, the Session and the link) come in as
 * dependencies; the Git steps run here against the project.
 */

export interface NewChangeRequestSession {
  readonly projectPath: string
  /** The request's reference and title, so the Sidebar row is findable at once. */
  readonly title: string
  /** The local branch the worktree is born on; it exists when the Session is created. */
  readonly branch: string
  /** What birth starts from if the branch is gone by the first Run. */
  readonly baseRef: string
}

export interface WorkOnChangeRequestDependencies<E, R> {
  /** The page's detail of the request, with the project here whose repository it is. */
  readonly readDetail: (
    url: string,
  ) => Effect.Effect<ChangeRequestOutcome<ChangeRequestPageDetail>, E, R>
  /** The project's remote that holds the request's repository, or null when it has none. */
  readonly remoteName: (projectPath: string) => Effect.Effect<string | null, E, R>
  /**
   * The Session Work on this already started for the request in the project, on one of
   * `branches`, or on one of `linkedBranches` when it links the request, or null: a retry or a
   * second click answers that Session instead of a new one.
   */
  readonly startedSession: (input: {
    readonly url: string
    readonly projectPath: string
    readonly branches: readonly string[]
    readonly linkedBranches: readonly string[]
  }) => Effect.Effect<StartedSession | null, E, R>
  readonly createSession: (input: NewChangeRequestSession) => Effect.Effect<SessionId, E, R>
  /** Names the new Session's pending worktree after `branch`; false when it was not pending. */
  readonly nameWorktreeBranch: (
    sessionId: SessionId,
    branch: string,
  ) => Effect.Effect<boolean, E, R>
  /**
   * Links the request to the Session, by the person, with the branches the detail read, so the
   * page can offer "Open in Changes" before the link's snapshot is read again. False when the
   * link was refused.
   */
  readonly link: (sessionId: SessionId, request: LinkedRequest) => Effect.Effect<boolean, E, R>
}

export interface StartedSession {
  readonly sessionId: SessionId
  readonly branch: string
}

/** What Work on this links of the request it read. */
export interface LinkedRequest {
  readonly url: string
  readonly title: string
  readonly headRef: string
  readonly baseRef: string
}

function refused(reason: WorkOnChangeRequestRefusal, message: string) {
  const result: WorkOnChangeRequestResult = { status: 'refused', reason, message }
  return result
}

function closedRefusal(detail: ChangeRequestPageDetail['detail'], noun: string) {
  return detail.state === 'merged'
    ? refused(
        'request-closed',
        `This ${noun} is already merged. Start a new Session from its base branch instead.`,
      )
    : refused(
        'request-closed',
        `This ${noun} is closed. Reopen it on ${detail.repository.host} to work on it.`,
      )
}

type Started = Extract<WorkOnChangeRequestResult, { status: 'started' }>

/** What is wrong with a Session that exists, said once with the answer that names it. */
function startedWith(started: Started, problems: readonly (string | null)[]) {
  const said = problems.filter((problem) => problem !== null)
  const result: WorkOnChangeRequestResult =
    said.length === 0 ? started : { ...started, warning: said.join(' ') }
  return result
}

const NOT_LINKED =
  'The request could not be linked to it, so link it from the Session to watch it there.'

function readRefusal(failure: Extract<ChangeRequestOutcome<unknown>, { ok: false }>) {
  return refused(failure.code === 'unsupported' ? 'unsupported' : 'fetch-failed', failure.message)
}

function startBranch<E, R>(
  page: ChangeRequestPageDetail & { readonly projectPath: string },
  remoteName: string,
  dependencies: WorkOnChangeRequestDependencies<E, R>,
) {
  const { detail, projectPath } = page
  const gitLab = detail.repository.provider === 'gitlab'
  return Effect.gen(function* () {
    const prepared = yield* prepareChangeRequestBranch({
      projectPath,
      remoteName,
      url: detail.url,
      headRef: detail.headRef,
      number: detail.number,
      noun: gitLab ? 'merge request' : 'pull request',
      forkPrefix: gitLab ? 'mr' : 'pr',
      crossRepository: detail.crossRepository ?? null,
    })
    if (!prepared.ok) return refused(prepared.reason, prepared.message)
    const sessionId = yield* dependencies.createSession({
      projectPath,
      title: boundGeneratedSessionTitle(`#${String(detail.number)} ${detail.title.trim()}`),
      branch: prepared.branch,
      baseRef: prepared.baseRef,
    })
    // The Session exists from here: what fails now is said with it, never as a failure.
    const named = yield* dependencies
      .nameWorktreeBranch(sessionId, prepared.branch)
      .pipe(Effect.catch(() => Effect.succeed(false)))
    const linked = yield* linkTo(sessionId, detail, dependencies)
    return startedWith(
      {
        status: 'started',
        sessionId,
        projectPath,
        branch: prepared.branch,
        pushesToRequest: prepared.pushesToRequest,
      },
      [
        named
          ? null
          : `The Session's worktree could not be put on ${prepared.branch}, so its first Run starts on a branch of its own; check out ${prepared.branch} there.`,
        prepared.keptUpstream === null
          ? null
          : `Your branch ${prepared.branch} already tracks ${prepared.keptUpstream}, so OpenWaggle left it as it was: a push goes there, not to the ${gitLab ? 'merge request' : 'pull request'}.`,
        linked ? null : NOT_LINKED,
      ],
    )
  }).pipe(Effect.uninterruptible)
}

function linkTo<E, R>(
  sessionId: SessionId,
  detail: ChangeRequestPageDetail['detail'],
  dependencies: WorkOnChangeRequestDependencies<E, R>,
) {
  return dependencies
    .link(sessionId, {
      url: detail.url,
      title: detail.title,
      headRef: detail.headRef,
      baseRef: detail.baseRef,
    })
    .pipe(Effect.catch(() => Effect.succeed(false)))
}

/**
 * The branches a Session Work on this started for the request can be on. A fork's request is
 * never on the bare head name, so a Session there is someone else's. When the host does not say
 * whether the head is a fork's, the bare name counts only for a Session that links the request:
 * Git decided which name the first call made, and an unlinked Session on that name may be
 * unrelated work.
 */
function startedBranches(detail: ChangeRequestPageDetail['detail']) {
  const prefix = detail.repository.provider === 'gitlab' ? 'mr' : 'pr'
  const forkBranch = `${prefix}-${String(detail.number)}-${detail.headRef}`
  const none: readonly string[] = []
  if (detail.crossRepository === true) return { branches: [forkBranch], linkedBranches: none }
  if (detail.crossRepository === false) {
    return { branches: [detail.headRef, forkBranch], linkedBranches: none }
  }
  return { branches: [forkBranch], linkedBranches: [detail.headRef] }
}

/** The Session Work on this already started for the request, linked again, or null. */
function alreadyStarted<E, R>(
  page: ChangeRequestPageDetail & { readonly projectPath: string },
  dependencies: WorkOnChangeRequestDependencies<E, R>,
) {
  const { detail, projectPath } = page
  return Effect.gen(function* () {
    const found = yield* dependencies.startedSession({
      url: detail.url,
      projectPath,
      ...startedBranches(detail),
    })
    if (found === null) return null
    const linked = yield* linkTo(found.sessionId, detail, dependencies)
    return startedWith(
      {
        status: 'started',
        sessionId: found.sessionId,
        projectPath,
        branch: found.branch,
        pushesToRequest: found.branch === detail.headRef && detail.crossRepository !== true,
      },
      [linked ? null : NOT_LINKED],
    )
  })
}

/** The calls for one request run one after the other, so a second click finds the first's. */
const running = new Map<string, Promise<void>>()

function oneAtATime<A, E, R>(key: string, effect: Effect.Effect<A, E, R>) {
  return Effect.suspend(() => {
    const before = running.get(key) ?? Promise.resolve()
    const mine = Promise.withResolvers<void>()
    const turn = before.then(() => mine.promise)
    running.set(key, turn)
    return Effect.promise(() => before).pipe(
      Effect.andThen(effect),
      Effect.ensuring(
        Effect.sync(() => {
          mine.resolve()
          if (running.get(key) === turn) running.delete(key)
        }),
      ),
    )
  })
}

export function workOnChangeRequestWith<E, R>(
  url: string,
  dependencies: WorkOnChangeRequestDependencies<E, R>,
) {
  return oneAtATime(url, workOn(url, dependencies))
}

function workOn<E, R>(url: string, dependencies: WorkOnChangeRequestDependencies<E, R>) {
  return Effect.gen(function* () {
    const read = yield* dependencies.readDetail(url)
    if (!read.ok) return readRefusal(read)
    const { detail, projectPath } = read.value
    const noun = detail.repository.provider === 'gitlab' ? 'merge request' : 'pull request'
    if (projectPath === null) {
      return refused(
        'not-a-project',
        'This repository is not one of your projects. You can read and review the request. To work on it, add a clone of the repository as a project.',
      )
    }
    if (detail.state === 'merged' || detail.state === 'closed') return closedRefusal(detail, noun)
    if (!(yield* Effect.promise(() => projectIsRepository(projectPath)))) {
      return refused(
        'project-missing',
        `The project folder ${projectPath} is missing or is no longer a Git repository. Restore the folder, or remove the project and add it again.`,
      )
    }
    const remoteName = yield* dependencies.remoteName(projectPath)
    if (remoteName === null) {
      return refused(
        'unsupported',
        `OpenWaggle found no remote for this ${noun}'s repository in ${projectPath}. Add the remote to that folder, then try again.`,
      )
    }
    const page = { ...read.value, projectPath }
    const started = yield* alreadyStarted(page, dependencies)
    if (started !== null) return started
    return yield* startBranch(page, remoteName, dependencies)
  })
}
