import type { SessionId } from '@shared/types/brand'
import type { ChangeRequestOutcome } from '@shared/types/change-request-driver'
import type { ChangeRequestPageDetail } from '@shared/types/change-request-page'
import type {
  WorkOnChangeRequestRefusal,
  WorkOnChangeRequestResult,
} from '@shared/types/change-request-work-on'
import type { SourceControlRepositoryIdentity } from '@shared/types/change-request'
import * as Effect from 'effect/Effect'
import { boundGeneratedSessionTitle } from '@shared/session-title'
import {
  answeredByGitHub,
  linkedChangeRequestKey,
  parseChangeRequestUrl,
} from '@shared/utils/change-request-url'
import {
  prepareChangeRequestBranch,
  projectIsRepository,
} from '../services/git/change-request-work-on-branch'
import type { GitSignIn } from '../services/git/git-host-credential'
import {
  alreadyStarted,
  keptUpstreamWarning,
  linkTo,
  NOT_LINKED,
  startedWith,
} from './change-request-work-on-started'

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
  readonly remoteName: (
    projectPath: string,
    repository: SourceControlRepositoryIdentity,
  ) => Effect.Effect<string | null, E, R>
  /** How Git signs in to the repository's host to fetch the request's head. */
  readonly gitSignIn: (
    repository: SourceControlRepositoryIdentity,
  ) => Effect.Effect<GitSignIn, E, R>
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
  /** Its worktree is pending on the name it was born with, so Work on this names it. */
  readonly unnamed: boolean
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

function readRefusal(failure: Extract<ChangeRequestOutcome<unknown>, { ok: false }>) {
  return refused(failure.code === 'unsupported' ? 'unsupported' : 'fetch-failed', failure.message)
}

/**
 * Makes or moves the request's branch, then puts a Session's worktree on it: a new Session, or
 * `resume`, a Session linking the request whose pending worktree is still on its born name.
 */
function startBranch<E, R>(
  page: ChangeRequestPageDetail & { readonly projectPath: string },
  remoteName: string,
  dependencies: WorkOnChangeRequestDependencies<E, R>,
  resume: SessionId | null,
) {
  const { detail, projectPath } = page
  const gitLab = detail.repository.provider === 'gitlab'
  return Effect.gen(function* () {
    const signIn = yield* dependencies.gitSignIn(detail.repository)
    const prepared = yield* prepareChangeRequestBranch({
      projectPath,
      remoteName,
      url: detail.url,
      headRef: detail.headRef,
      number: detail.number,
      noun: gitLab ? 'merge request' : 'pull request',
      forkPrefix: gitLab ? 'mr' : 'pr',
      crossRepository: detail.crossRepository ?? null,
      headCommit: detail.headCommit,
      gitCredential: signIn.credential,
      ...(signIn.advice === null ? {} : { signInAdvice: signIn.advice }),
    })
    if (!prepared.ok) return refused(prepared.reason, prepared.message)
    const sessionId =
      resume ??
      (yield* dependencies.createSession({
        projectPath,
        title: boundGeneratedSessionTitle(
          `${gitLab ? '!' : '#'}${String(detail.number)} ${detail.title.trim()}`,
        ),
        branch: prepared.branch,
        baseRef: prepared.baseRef,
      }))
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
          : keptUpstreamWarning(prepared.branch, prepared.keptUpstream, detail),
        linked ? null : NOT_LINKED,
      ],
    )
  }).pipe(Effect.uninterruptible)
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

/**
 * The request's identity key, so spellings of one address (case, a trailing slash, a query) wait
 * for each other; the address itself when it does not parse. Any host may be GitHub here: the
 * key only has to name one request the same way each time.
 */
function requestKeyOf(url: string) {
  const identity = parseChangeRequestUrl(url, answeredByGitHub)
  return identity === null ? url : linkedChangeRequestKey(identity)
}

export function workOnChangeRequestWith<E, R>(
  url: string,
  dependencies: WorkOnChangeRequestDependencies<E, R>,
) {
  return oneAtATime(requestKeyOf(url), workOn(url, dependencies))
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
    const remoteName = yield* dependencies.remoteName(projectPath, detail.repository)
    if (remoteName === null) {
      return refused(
        'unsupported',
        `OpenWaggle found no remote for this ${noun}'s repository in ${projectPath}. Add the remote to that folder, then try again.`,
      )
    }
    const page = { ...read.value, projectPath }
    const started = yield* alreadyStarted(page, remoteName, dependencies)
    if (started !== null && !('resume' in started)) return started
    return yield* startBranch(page, remoteName, dependencies, started?.resume ?? null)
  })
}
