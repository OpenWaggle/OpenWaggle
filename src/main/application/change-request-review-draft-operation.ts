import { matchBy } from '@openwaggle/ts-match'
import type { SchemaType } from '@shared/schema'
import type { changeRequestReviewDraftOperationSchema } from '@shared/schemas/change-request-review-draft'
import type { ChangeRequestTarget } from '@shared/types/change-request-driver'
import type { ChangeRequestReviewDraftResult } from '@shared/types/change-request-review-draft'
import type { LinkedChangeRequestTarget } from '@shared/types/linked-change-request'
import { linkedChangeRequestIdentityOf } from '@shared/utils/change-request-url'
import * as Effect from 'effect/Effect'
import { sourceControlSettingsAccess } from '../services/source-control/source-control-runtime'
import { settingsGitHubHostTest } from '../services/source-control/source-control-settings-access'
import {
  clearReviewDraft,
  deleteReviewDraftComment,
  readReviewDraft,
  saveReviewDraftComment,
  setReviewDraftBody,
} from './change-request-review-drafts'

/*
 * `change-requests:review-draft` (ADR 0108): a window names the request by its address, as every
 * Pull requests page channel does, and the Host keys the draft by the request.
 */

type DraftOperation = SchemaType<typeof changeRequestReviewDraftOperationSchema>

const UNKEYED: ChangeRequestReviewDraftResult = {
  status: 'refused',
  reason: 'unsupported-request',
  message:
    'OpenWaggle cannot keep a review draft for this request because it cannot read its address.',
}

/** The request an address names on a host with a driver, or null. */
export function draftTargetOf(target: LinkedChangeRequestTarget) {
  return Effect.promise(() => sourceControlSettingsAccess().read()).pipe(
    Effect.map((settings) => {
      const identity = linkedChangeRequestIdentityOf(target, settingsGitHubHostTest(settings))
      if (identity === null) return null
      const { provider, host, owner, repository, number } = identity
      if (provider !== 'github' && provider !== 'gitlab') return null
      if (host === null || owner === null || repository === null || number === null) return null
      const request: ChangeRequestTarget = {
        repository: { provider, host, owner, repository },
        number,
      }
      return request
    }),
  )
}

function run(request: ChangeRequestTarget, operation: DraftOperation) {
  return matchBy(operation, 'op').cases((group) => [
    group('read', ({ headCommit }) =>
      readReviewDraft(request, headCommit).pipe(
        Effect.map((draft) => {
          const result: ChangeRequestReviewDraftResult = { status: 'saved', draft }
          return result
        }),
      ),
    ),
    group('save-comment', ({ comment, headCommit }) =>
      saveReviewDraftComment(request, comment, headCommit),
    ),
    group('delete-comment', ({ id, headCommit }) =>
      deleteReviewDraftComment(request, id, headCommit),
    ),
    group('set-body', ({ body, headCommit }) => setReviewDraftBody(request, body, headCommit)),
    group('clear', () =>
      clearReviewDraft(request).pipe(
        Effect.as<ChangeRequestReviewDraftResult>({ status: 'saved', draft: null }),
      ),
    ),
  ])
}

export function runReviewDraftOperation(
  target: LinkedChangeRequestTarget,
  operation: DraftOperation,
) {
  return draftTargetOf(target).pipe(
    Effect.flatMap((request) =>
      request === null ? Effect.succeed(UNKEYED) : run(request, operation),
    ),
  )
}
