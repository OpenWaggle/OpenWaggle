import type { SessionId } from './brand'

/*
 * "Work on this" for an issue (issue #702, PR #834, ADR 0108): a new Session in the project that
 * holds the issue's repository, with the issue linked to it by the person. An issue has no
 * branch, so the Session is a plain new one on a fresh managed worktree, as the pull request's
 * "Work on this" makes one before it names the request's branch. The window seeds the composer.
 */

/**
 * Why "Work on this" did not start a Session. Each comes with a sentence that says what to do.
 * - `not-a-project`: no project here has the issue's repository. The window offers to clone it.
 * - `project-missing`: the project's folder is gone or is no longer a git repository.
 * - `fetch-failed`: the issue could not be read.
 * - `unsupported`: the issue's host or address is one OpenWaggle cannot read.
 */
export type WorkOnIssueRefusal =
  | 'not-a-project'
  | 'project-missing'
  | 'fetch-failed'
  | 'unsupported'

export type WorkOnIssueResult =
  | {
      readonly status: 'started'
      readonly sessionId: SessionId
      readonly projectPath: string
      /**
       * What went wrong once the Session existed (the issue not linked), as a sentence the page
       * shows once beside the Session it names.
       */
      readonly warning?: string
    }
  | {
      readonly status: 'refused'
      readonly reason: WorkOnIssueRefusal
      readonly message: string
    }
