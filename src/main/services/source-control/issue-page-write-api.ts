import { matchBy } from '@openwaggle/ts-match'
import { safeDecodeUnknown } from '@shared/schema'
import { issueCreateRequestSchema, issueWriteSchema } from '@shared/schemas/issue-page'
import { SessionId } from '@shared/types/brand'
import type { IssueCreateResult, IssueWriteResult } from '@shared/types/issue-page'
import type { IssueRepositoryTarget } from '@shared/types/issue-tracker'
import type { LinkedIssueTarget } from '@shared/types/linked-issue'
import type { IssuePageBackend, IssueWindowAnswer } from './issue-page-api'
import { resolveIssueTarget } from './issue-page-api'
import { splitIssueRepository } from './issue-page-list-api'

export async function writeIssueFromWindow(
  target: LinkedIssueTarget,
  rawWrite: unknown,
  backend: IssuePageBackend,
) {
  const decoded = safeDecodeUnknown(issueWriteSchema, rawWrite)
  if (!decoded.success) {
    const invalid: IssueWindowAnswer<IssueWriteResult> = {
      ok: false,
      invalid: 'Invalid issue write payload.',
    }
    return invalid
  }
  const resolved = await resolveIssueTarget(target, backend)
  if ('error' in resolved) {
    const refusedAnswer: IssueWindowAnswer<IssueWriteResult> = {
      ok: true,
      value: { status: 'refused', code: resolved.code, message: resolved.error },
    }
    return refusedAnswer
  }
  const write = decoded.data
  const outcome = await backend.service(async (service) =>
    matchBy(write, 'action')
      .with('comment', (w) => service.comment(resolved, w.body))
      .with('edit-comment', (w) =>
        service.updateComment(resolved, { commentId: w.commentId, body: w.body }),
      )
      .with('update', (w) =>
        service.update(resolved, {
          ...(w.title === undefined ? {} : { title: w.title }),
          ...(w.body === undefined ? {} : { body: w.body }),
        }),
      )
      .with('set-state', (w) =>
        service.setState(resolved, {
          state: w.state,
          ...(w.stateReason === undefined ? {} : { stateReason: w.stateReason }),
        }),
      )
      .with('set-labels', (w) =>
        service.setLabels(resolved, { labels: w.labels, applied: w.applied }),
      )
      .with('set-assignees', (w) =>
        service.setAssignees(resolved, { assignees: w.assignees, assigned: w.assigned }),
      )
      .with('react', (w) =>
        service.setReaction(resolved, {
          ...(w.subjectId === undefined ? {} : { subjectId: w.subjectId }),
          content: w.content,
          reacted: w.reacted,
        }),
      )
      .exhaustive(),
  )
  if (!outcome.ok) {
    const refused =
      outcome.code === 'unsupported' || outcome.code === 'forbidden' || outcome.code === 'rejected'
    const failedAnswer: IssueWindowAnswer<IssueWriteResult> = {
      ok: true,
      value: {
        status: refused ? 'refused' : 'failed',
        code: outcome.code,
        message: outcome.message,
      },
    }
    return failedAnswer
  }
  const detail = outcome.value !== null && typeof outcome.value === 'object' ? outcome.value : null
  const answer: IssueWindowAnswer<IssueWriteResult> = {
    ok: true,
    value: {
      status: 'done',
      detail,
      ...(outcome.notice === undefined ? {} : { notice: outcome.notice }),
    },
  }
  return answer
}

export async function createIssueFromWindow(rawRequest: unknown, backend: IssuePageBackend) {
  const decoded = safeDecodeUnknown(issueCreateRequestSchema, rawRequest)
  if (!decoded.success) {
    const invalid: IssueWindowAnswer<IssueCreateResult> = {
      ok: false,
      invalid: 'Invalid issue create request.',
    }
    return invalid
  }
  const req = decoded.data
  const split = splitIssueRepository(req.target.repository)
  if (split === null) {
    const invalidTarget: IssueWindowAnswer<IssueCreateResult> = {
      ok: true,
      value: {
        status: 'refused',
        code: 'invalid-target',
        message: `"${req.target.repository}" is not a valid owner/repository path.`,
      },
    }
    return invalidTarget
  }
  const hostTracker = await backend.trackerForHost(req.target.host)
  if (hostTracker !== req.target.tracker) {
    const unsupportedHost: IssueWindowAnswer<IssueCreateResult> = {
      ok: true,
      value: {
        status: 'refused',
        code: 'unsupported',
        message:
          hostTracker === null
            ? `OpenWaggle does not know which issue tracker serves ${req.target.host}.`
            : `${req.target.host} is configured for ${hostTracker}, not ${req.target.tracker}.`,
      },
    }
    return unsupportedHost
  }
  const repoTarget: IssueRepositoryTarget = {
    tracker: req.target.tracker,
    host: req.target.host,
    owner: split.owner,
    repository: split.repository,
    ...(req.target.projectPath === undefined ? {} : { workingPath: req.target.projectPath }),
  }
  const outcome = await backend.service((service) =>
    service.create(repoTarget, {
      title: req.title,
      ...(req.body === undefined ? {} : { body: req.body }),
      ...(req.labels === undefined ? {} : { labels: req.labels }),
      ...(req.assignees === undefined ? {} : { assignees: req.assignees }),
    }),
  )
  if (!outcome.ok) {
    const refused =
      outcome.code === 'unsupported' || outcome.code === 'forbidden' || outcome.code === 'rejected'
    const failedAnswer: IssueWindowAnswer<IssueCreateResult> = {
      ok: true,
      value: {
        status: refused ? 'refused' : 'failed',
        code: outcome.code,
        message: outcome.message,
      },
    }
    return failedAnswer
  }
  if (req.linkToSessionId !== undefined) {
    await backend
      .linkCreatedIssue(SessionId(req.linkToSessionId), outcome.value.url)
      .catch(() => {})
  }
  const answer: IssueWindowAnswer<IssueCreateResult> = {
    ok: true,
    value: {
      status: 'done',
      issue: outcome.value,
      ...(outcome.notice === undefined ? {} : { notice: outcome.notice }),
    },
  }
  return answer
}
