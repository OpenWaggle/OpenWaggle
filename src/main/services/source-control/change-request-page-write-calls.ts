import { matchBy } from '@openwaggle/ts-match'
import type { ChangeRequestReviewInput } from '@shared/types/change-request-conversation'
import type { ChangeRequestOutcome, ChangeRequestTarget } from '@shared/types/change-request-driver'
import type { ChangeRequestDetail } from '@shared/types/change-request-hosted'
import type { ChangeRequestWrite } from '@shared/types/change-request-write'
import type { ChangeRequestService } from './change-request-service'

/*
 * One window write as the change-request service call that applies it (ADR 0108). The service
 * checks the host's capabilities, refuses what it cannot do, and tells every reader, the agent's
 * tools and the watches included, that the request changed.
 */

/** A write whose answer carries no request: the page reads it again. */
async function withoutDetail<T>(outcome: Promise<ChangeRequestOutcome<T>>) {
  const settled = await outcome
  const answer: ChangeRequestOutcome<ChangeRequestDetail | null> = settled.ok
    ? { ...settled, value: null }
    : settled
  return answer
}

/** A review, pinned to the head its line comments were written on. */
function reviewInput(write: Extract<ChangeRequestWrite, { action: 'submit-review' }>) {
  const { verdict, body, expectedHeadCommit } = write
  const [first, ...rest] = write.comments
  const input: ChangeRequestReviewInput =
    first === undefined
      ? { verdict, body, comments: [], expectedHeadCommit }
      : { verdict, body, comments: [first, ...rest], expectedHeadCommit }
  return input
}

/** Applies `write` to `request` through the service. */
export function applyWrite(
  service: ChangeRequestService,
  request: ChangeRequestTarget,
  write: ChangeRequestWrite,
) {
  return matchBy(write, 'action').cases((group) => [
    group('comment', ({ body }) => withoutDetail(service.comment(request, body))),
    group('edit-comment', ({ commentId, kind, body }) =>
      withoutDetail(service.updateComment(request, { commentId, kind, body })),
    ),
    group('reply', ({ threadId, body }) =>
      withoutDetail(service.replyToThread(request, { threadId, body })),
    ),
    group('resolve-thread', ({ threadId, resolved }) =>
      withoutDetail(service.setThreadResolved(request, { threadId, resolved })),
    ),
    group('react', ({ subjectId, content, reacted }) =>
      withoutDetail(
        service.setReaction(request, {
          content,
          reacted,
          ...(subjectId === undefined ? {} : { subjectId }),
        }),
      ),
    ),
    group('update', ({ action: _action, ...fields }) =>
      withoutDetail(service.update(request, fields)),
    ),
    group('set-labels', ({ labels, applied }) =>
      withoutDetail(service.setLabels(request, { labels, applied })),
    ),
    group('set-reviewers', ({ reviewers, requested }) =>
      withoutDetail(service.setReviewers(request, { reviewers, requested })),
    ),
    group(
      'ready',
      'draft',
      'close',
      'reopen',
      'delete-branch',
      'disable-auto-merge',
      ({ action }) => service.runAction(request, { action }),
    ),
    group('update-branch', ({ method }) =>
      service.runAction(request, {
        action: 'update-branch',
        ...(method === undefined ? {} : { method }),
      }),
    ),
    group('merge', 'enable-auto-merge', ({ action, method, expectedHeadCommit }) =>
      service.runAction(request, { action, method, expectedHeadCommit }),
    ),
    group('rerun-checks', ({ checkIds }) =>
      withoutDetail(service.rerunChecks(request, { checkIds })),
    ),
    group('set-viewed-files', ({ files }) => withoutDetail(service.setViewedFiles(request, files))),
    group('submit-review', (review) =>
      withoutDetail(service.submitReview(request, reviewInput(review))),
    ),
  ])
}
