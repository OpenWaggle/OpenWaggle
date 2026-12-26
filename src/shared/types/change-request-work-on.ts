import type { SessionId } from './brand'

/*
 * "Work on this" (issue #702 story 44, ADR 0108): a new Session whose managed worktree is on a
 * change request's branch, with the request linked to it by the person.
 */

/**
 * Why "Work on this" did not start a Session. Each comes with a sentence that says what to do.
 * - `not-a-project`: no project here has the request's repository. The request still reads and
 *   reviews (story 45).
 * - `project-missing`: the project's folder is gone or is no longer a git repository.
 * - `branch-checked-out`: another worktree has the branch checked out.
 * - `branch-diverged`: a local branch of that name has commits the request's head lacks.
 * - `request-closed`: the request is merged or closed.
 * - `fetch-failed`: the head could not be fetched.
 * - `repository-busy`: another OpenWaggle process kept the repository's Git lock past the wait.
 * - `unsupported`: the request's host or address is one OpenWaggle cannot check out.
 */
export type WorkOnChangeRequestRefusal =
  | 'not-a-project'
  | 'project-missing'
  | 'branch-checked-out'
  | 'branch-diverged'
  | 'request-closed'
  | 'fetch-failed'
  | 'repository-busy'
  | 'unsupported'

export type WorkOnChangeRequestResult =
  | {
      readonly status: 'started'
      readonly sessionId: SessionId
      readonly projectPath: string
      /** The local branch the worktree is on. */
      readonly branch: string
      /** The branch pushes to the request's head (same repository), or tracks nothing (a fork). */
      readonly pushesToRequest: boolean
      /**
       * What went wrong once the Session existed (its worktree not on the branch, the request
       * not linked), as a sentence the page shows once beside the Session it names.
       */
      readonly warning?: string
    }
  | {
      readonly status: 'refused'
      readonly reason: WorkOnChangeRequestRefusal
      readonly message: string
    }
