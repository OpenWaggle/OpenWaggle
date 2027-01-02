import { boundGeneratedSessionTitle } from '@shared/session-title'
import type { SessionId } from '@shared/types/brand'
import type { IssuePageDetail } from '@shared/types/issue-page'
import type { IssueOutcome } from '@shared/types/issue-tracker'
import type { WorkOnIssueRefusal, WorkOnIssueResult } from '@shared/types/issue-work-on'
import * as Effect from 'effect/Effect'
import type { NewWorktreeSession } from './new-worktree-session'

/*
 * "Work on this" for an issue (issue #702, PR #834): a new Session in the project that holds the
 * issue's repository, on a fresh managed worktree as the pull request's Work on this makes one,
 * with the issue linked to it by the person. The steps that need the Host (the issue read, the
 * Session and the link) come in as dependencies, as for a pull request (`change-request-work-on-flow.ts`).
 */

export interface WorkOnIssueDependencies<E, R> {
  /** The page's detail of the issue, with the project here whose repository it is. */
  readonly readDetail: (url: string) => Effect.Effect<IssueOutcome<IssuePageDetail>, E, R>
  /** Whether the project's folder is still a Git repository. */
  readonly projectIsRepository: (projectPath: string) => Effect.Effect<boolean, E, R>
  readonly createSession: (input: NewWorktreeSession) => Effect.Effect<SessionId, E, R>
  /** Links the issue to the Session, by the person. False when the link was refused. */
  readonly link: (sessionId: SessionId, url: string) => Effect.Effect<boolean, E, R>
}

export const ISSUE_NOT_LINKED =
  'The issue could not be linked to it, so link it from the Session to follow it there.'

function refused(reason: WorkOnIssueRefusal, message: string) {
  const result: WorkOnIssueResult = { status: 'refused', reason, message }
  return result
}

/** What a Sidebar row says of the Session: the issue's number and title. */
function sessionTitle(detail: IssuePageDetail['detail']) {
  return boundGeneratedSessionTitle(`Issue #${String(detail.number)} ${detail.title.trim()}`)
}

export function workOnIssueWith<E, R>(url: string, dependencies: WorkOnIssueDependencies<E, R>) {
  return Effect.gen(function* () {
    const read = yield* dependencies.readDetail(url)
    if (!read.ok) {
      return refused(read.code === 'unsupported' ? 'unsupported' : 'fetch-failed', read.message)
    }
    const { detail, projectPath } = read.value
    if (projectPath === null) {
      return refused(
        'not-a-project',
        `${detail.repository} is not one of your projects. You can read the issue. To work on it, add a clone of the repository as a project.`,
      )
    }
    if (!(yield* dependencies.projectIsRepository(projectPath))) {
      return refused(
        'project-missing',
        `The project folder ${projectPath} is missing or is no longer a Git repository. Restore the folder, or remove the project and add it again.`,
      )
    }
    return yield* Effect.gen(function* () {
      const sessionId = yield* dependencies.createSession({
        projectPath,
        title: sessionTitle(detail),
      })
      // The Session exists from here: what fails now is said with it, never as a failure.
      const linked = yield* dependencies
        .link(sessionId, detail.url)
        .pipe(Effect.catch(() => Effect.succeed(false)))
      const started: WorkOnIssueResult = {
        status: 'started',
        sessionId,
        projectPath,
        ...(linked ? {} : { warning: ISSUE_NOT_LINKED }),
      }
      return started
    }).pipe(Effect.uninterruptible)
  })
}
