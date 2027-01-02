import type { SessionId } from '@shared/types/brand'
import type { IssuePageDetail } from '@shared/types/issue-page'
import type { IssueOutcome } from '@shared/types/issue-tracker'
import type { LinkedIssueTarget } from '@shared/types/linked-issue'
import * as Effect from 'effect/Effect'
import { createLogger } from '../logger'
import type { LinkedIssueRepository } from '../ports/linked-issue-repository'
import { projectIsRepository } from '../services/git/change-request-work-on-branch'
import {
  type IssuePageBackend,
  readIssueFromWindow,
} from '../services/source-control/issue-page-api'
import { workOnIssueWith } from './issue-work-on-flow'
import { linkIssue } from './linked-issues'
import { createNewWorktreeSession } from './new-worktree-session'

const logger = createLogger('issue-work-on')

function unreadable(message: string) {
  const outcome: IssueOutcome<IssuePageDetail> = { ok: false, code: 'unknown', message }
  return outcome
}

/** The issue's detail through the Issues page's read (`issue-page-api.ts`), project included. */
function readDetail(target: LinkedIssueTarget, backend: IssuePageBackend) {
  return Effect.promise(async () => {
    try {
      const answer = await readIssueFromWindow(target, 'detail', backend)
      if (!answer.ok) return unreadable(answer.invalid)
      return answer.value.section === 'detail'
        ? answer.value.outcome
        : unreadable('OpenWaggle could not read this issue. Try again.')
    } catch (cause) {
      logger.warn('Could not read an issue to work on it', {
        url: target.url,
        error: cause instanceof Error ? cause.message : String(cause),
      })
      return unreadable('OpenWaggle could not read this issue. Try again.')
    }
  })
}

function link(sessionId: SessionId, url: string) {
  return linkIssue(sessionId, { url }, 'person').pipe(
    Effect.map((result) => {
      if (result.status === 'linked' || result.status === 'unchanged') return true
      logger.warn('Could not link the issue to its new Session', { url, status: result.status })
      return false
    }),
  )
}

/**
 * "Work on this" for an issue: a new Session in the project that holds its repository, with the
 * issue linked to it, or the refusal that says what to do.
 */
export function workOnIssue(target: LinkedIssueTarget, backend: IssuePageBackend) {
  return workOnIssueWith<unknown, LinkedIssueRepository>(target.url, {
    readDetail: () => readDetail(target, backend),
    projectIsRepository: (projectPath) => Effect.promise(() => projectIsRepository(projectPath)),
    createSession: createNewWorktreeSession,
    link,
  })
}
