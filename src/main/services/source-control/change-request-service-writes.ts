import type { OpenChangeRequestPayload } from '@shared/types/change-request'
import type {
  ChangeRequestCommentUpdate,
  ChangeRequestLabelsInput,
  ChangeRequestReactionInput,
  ChangeRequestReviewersInput,
  ChangeRequestReviewInput,
  ChangeRequestThreadReply,
  ChangeRequestThreadResolution,
} from '@shared/types/change-request-conversation'
import type {
  ChangeRequestActionInput,
  ChangeRequestCapabilities,
  ChangeRequestHostTarget,
  ChangeRequestOutcome,
  ChangeRequestRepositoryTarget,
  ChangeRequestTarget,
  ChangeRequestUpdateInput,
} from '@shared/types/change-request-driver'
import type { CreatedRepository, CreateRepositoryInput } from '@shared/types/repository-publish'
import type {
  ChangeRequestCheckout,
  ChangeRequestCheckSelection,
  ChangeRequestDriver,
} from '../../ports/change-request-driver'
import type {
  ChangeRequestCheckRerun,
  ChangeRequestDetail,
  ChangeRequestSummary,
  ChangeRequestViewedFile,
} from '@shared/types/change-request-hosted'
import {
  type ChangeRequestRead,
  type ChangeRequestServiceCore,
  isPrepared,
} from './change-request-service-core'
import {
  type ChangeRequestCapabilityFlag,
  invalidTargetFailure,
  unsupportedFailure,
} from './change-request-service-registry'

/*
 * The service's writes. Each one drops the request's cached reads and its repository's and host's
 * lists, whatever the answer (a failed write may still have reached the host), and a successful
 * one tells the request's subscribers.
 */

type Call<T> = (driver: ChangeRequestDriver) => Promise<ChangeRequestOutcome<T>> | undefined

/** Why the driver's declared capabilities refuse an action, or null when they allow it. */
function refusedAction(
  capabilities: ChangeRequestCapabilities,
  host: string,
  input: ChangeRequestActionInput,
) {
  if (!capabilities.actions.includes(input.action)) {
    return unsupportedFailure(host, `${input.action} change requests`)
  }
  if (input.action === 'merge' || input.action === 'enable-auto-merge') {
    if (!capabilities.mergeMethods.includes(input.method)) {
      return unsupportedFailure(host, `merge with the ${input.method} method`)
    }
  }
  if (
    (input.action === 'merge' || input.action === 'enable-auto-merge') &&
    input.expectedHeadCommit.trim().length === 0
  ) {
    return invalidTargetFailure('A merge needs the head commit it was confirmed against.')
  }
  if (input.action === 'update-branch' && input.method !== undefined) {
    if (!capabilities.updateBranchMethods.includes(input.method)) {
      return unsupportedFailure(host, `update a branch with the ${input.method} method`)
    }
  }
  return null
}

function requestWrite<T>(
  core: ChangeRequestServiceCore,
  target: ChangeRequestTarget,
  operation: string,
  flag: ChangeRequestCapabilityFlag | null,
  call: Call<T>,
  /** What the write's own answer says of the request, reported before the change. */
  answered: (value: T) => ChangeRequestRead | null = () => null,
) {
  const prepared = core.prepareRequest(target, operation, flag)
  if (!isPrepared(prepared)) return Promise.resolve<ChangeRequestOutcome<T>>(prepared)
  return core.invoke(prepared, target.repository.host, operation, call).then((outcome) => {
    core.dropRequest(target)
    if (outcome.ok) {
      const read = answered(outcome.value)
      if (read !== null) core.reportRead(read)
      core.notify(target, 'write', read !== null)
    }
    return outcome
  })
}

function withText<T>(text: string, what: string, write: () => Promise<ChangeRequestOutcome<T>>) {
  if (text.trim().length > 0) return write()
  return Promise.resolve<ChangeRequestOutcome<T>>(invalidTargetFailure(`${what} is empty.`))
}

/** Lifecycle, edits, checks and files of one request. */
function lifecycleWrites(core: ChangeRequestServiceCore) {
  return {
    runAction: (target: ChangeRequestTarget, input: ChangeRequestActionInput) => {
      const registered = core.registry.get(target.repository.provider)
      const refused = registered
        ? refusedAction(registered.capabilities, target.repository.host, input)
        : null
      if (refused) return Promise.resolve<ChangeRequestOutcome<ChangeRequestDetail | null>>(refused)
      return requestWrite(
        core,
        target,
        `${input.action} change requests`,
        null,
        (driver) => driver.runAction?.(target, input),
        // The host's own answer after the action, such as a merged request.
        (value) => (value === null ? null : { kind: 'detail', value }),
      )
    },
    update: (target: ChangeRequestTarget, input: ChangeRequestUpdateInput) => {
      if (input.title === undefined && input.body === undefined && input.baseRef === undefined) {
        return Promise.resolve<ChangeRequestOutcome<null>>(
          invalidTargetFailure('Nothing to change: give a title, a description or a base branch.'),
        )
      }
      // A new base needs `editBase`: a host may edit a title and keep the base.
      return input.baseRef === undefined
        ? requestWrite(core, target, 'edit change requests', 'edit', (driver) =>
            driver.update?.(target, input),
          )
        : requestWrite(core, target, 'move change requests to another base', 'editBase', (driver) =>
            driver.update?.(target, input),
          )
    },
  }
}

/** The conversation: comments, threads, reactions, reviews, reviewers and labels. */
function conversationWrites(core: ChangeRequestServiceCore) {
  return {
    comment: (target: ChangeRequestTarget, body: string) =>
      withText(body, 'The comment', () =>
        requestWrite(core, target, 'comment', 'comment', (driver) =>
          driver.comment?.(target, body),
        ),
      ),
    updateComment: (target: ChangeRequestTarget, input: ChangeRequestCommentUpdate) =>
      withText(input.body, 'The comment', () =>
        requestWrite(core, target, 'edit comments', 'editComment', (driver) =>
          driver.updateComment?.(target, input),
        ),
      ),
    replyToThread: (target: ChangeRequestTarget, input: ChangeRequestThreadReply) =>
      withText(input.body, 'The reply', () =>
        requestWrite(core, target, 'reply to review threads', 'threadReplies', (driver) =>
          driver.replyToThread?.(target, input),
        ),
      ),
    setThreadResolved: (target: ChangeRequestTarget, input: ChangeRequestThreadResolution) =>
      requestWrite(core, target, 'resolve review threads', 'resolveThreads', (driver) =>
        driver.setThreadResolved?.(target, input),
      ),
    setReaction: (target: ChangeRequestTarget, input: ChangeRequestReactionInput) =>
      requestWrite(core, target, 'react to comments', 'reactions', (driver) =>
        driver.setReaction?.(target, input),
      ),
    submitReview: (target: ChangeRequestTarget, input: ChangeRequestReviewInput) => {
      const capabilities = core.registry.get(target.repository.provider)?.capabilities
      const host = target.repository.host
      if (capabilities && !capabilities.reviewVerdicts.includes(input.verdict)) {
        return Promise.resolve<ChangeRequestOutcome<null>>(
          unsupportedFailure(host, `submit a review that says "${input.verdict}"`),
        )
      }
      if (capabilities && input.comments.length > 0 && !capabilities.lineComments) {
        return Promise.resolve<ChangeRequestOutcome<null>>(
          unsupportedFailure(host, 'submit line comments with a review'),
        )
      }
      return requestWrite(core, target, 'submit reviews', null, (driver) =>
        driver.submitReview?.(target, input),
      )
    },
    setReviewers: (target: ChangeRequestTarget, input: ChangeRequestReviewersInput) =>
      requestWrite(core, target, 'request reviewers', 'reviewers', (driver) =>
        driver.setReviewers?.(target, input),
      ),
    setLabels: (target: ChangeRequestTarget, input: ChangeRequestLabelsInput) =>
      requestWrite(core, target, 'set labels', 'labels', (driver) =>
        driver.setLabels?.(target, input),
      ),
  }
}

/** Viewed files, check re-runs, creation and checkout. */
function filesChecksAndCreation(core: ChangeRequestServiceCore) {
  return {
    setViewedFiles: (target: ChangeRequestTarget, files: readonly ChangeRequestViewedFile[]) =>
      requestWrite(core, target, 'mark files viewed', 'viewedFilesOnHost', (driver) =>
        driver.setViewedFiles?.(target, files),
      ),
    rerunChecks: (target: ChangeRequestTarget, input: ChangeRequestCheckSelection) =>
      requestWrite<readonly ChangeRequestCheckRerun[]>(
        core,
        target,
        're-run checks',
        'rerunChecks',
        (driver) => driver.rerunChecks?.(target, input),
      ),
    approveWorkflowRuns: (target: ChangeRequestTarget, expectedHeadCommit: string) =>
      requestWrite(core, target, 'approve workflow runs', 'approveWorkflowRuns', (driver) =>
        driver.approveWorkflowRuns?.(target, { expectedHeadCommit }),
      ),
    create: (target: ChangeRequestRepositoryTarget, payload: OpenChangeRequestPayload) => {
      const operation = payload.draft ? 'create draft change requests' : 'create change requests'
      const prepared = core.prepareRepository(
        target,
        operation,
        payload.draft ? 'draftRequests' : 'create',
      )
      if (!isPrepared(prepared)) {
        return Promise.resolve<ChangeRequestOutcome<ChangeRequestSummary>>(prepared)
      }
      return core
        .invoke(prepared, target.repository.host, operation, (driver) =>
          driver.create?.(target, payload),
        )
        .then((outcome) => {
          core.dropLists(target.repository)
          if (outcome.ok) {
            // A request opened from a fork lands in the repository it targets, upstream.
            core.dropLists(outcome.value.repository)
            core.reportRead({ kind: 'summary', value: outcome.value })
            core.notify(outcome.value, 'write', true)
          }
          return outcome
        })
    },
    /** Changes only the local checkout, so nothing cached is dropped. */
    checkout: (target: ChangeRequestTarget) => {
      const operation = 'check change requests out'
      if (target.workingPath === undefined) {
        return Promise.resolve<ChangeRequestOutcome<ChangeRequestCheckout>>(
          invalidTargetFailure('A checkout needs the working path to check the request out into.'),
        )
      }
      const prepared = core.prepareRequest(target, operation, 'checkout')
      if (!isPrepared(prepared)) {
        return Promise.resolve<ChangeRequestOutcome<ChangeRequestCheckout>>(prepared)
      }
      return core.invoke(prepared, target.repository.host, operation, (driver) =>
        driver.checkout?.(target),
      )
    },
    /** `createRepository`: creates a new empty repository on the host. */
    createRepository: (target: ChangeRequestHostTarget, input: CreateRepositoryInput) => {
      const operation = 'create repositories'
      const prepared = core.prepare(target.provider, target.host, operation, 'createRepository')
      if (!isPrepared(prepared)) {
        return Promise.resolve<ChangeRequestOutcome<CreatedRepository>>(prepared)
      }
      return core.invoke(prepared, target.host, operation, (driver) =>
        driver.createRepository?.(target, input),
      )
    },
  }
}

export function createChangeRequestWrites(core: ChangeRequestServiceCore) {
  return {
    ...lifecycleWrites(core),
    ...conversationWrites(core),
    ...filesChecksAndCreation(core),
  }
}
