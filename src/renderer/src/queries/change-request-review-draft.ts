import type {
  ChangeRequestReviewDraftCommentInput,
  ChangeRequestReviewDraftOperation,
  ChangeRequestReviewDraftResult,
} from '@shared/types/change-request-review-draft'
import {
  queryOptions,
  skipToken,
  useMutation,
  useQuery,
  useQueryClient,
} from '@tanstack/react-query'
import { api } from '@/shared/lib/ipc'
import { ipcFailureMessage } from '@/shared/lib/ipc-error-message'
import { changeRequestPageKeys } from './change-request-page-keys'

/*
 * Review drafts the Host keeps until they are submitted (story 41, ADR 0108): a review's body and
 * line comments per request, surviving a restart. A comment written on another head than the one
 * the window shows reads `outdated`; it is kept until the person deletes it or submits.
 */

async function draftOperation(url: string, operation: ChangeRequestReviewDraftOperation) {
  try {
    return await api.changeRequestReviewDraft({ url }, operation)
  } catch (error) {
    const refused: ChangeRequestReviewDraftResult = {
      status: 'refused',
      reason: 'unsupported-request',
      message: ipcFailureMessage(error, 'Could not reach the review draft.'),
    }
    return refused
  }
}

/**
 * The request's draft (`ChangeRequestReviewDraft`, or null when there is none) read against
 * `headCommit`, the head the window shows. `refusal` holds why it could not be read.
 */
export function useChangeRequestReviewDraft(url: string | null, headCommit: string | null) {
  const read = useQuery(
    queryOptions({
      queryKey: changeRequestPageKeys.reviewDraft(url ?? '', headCommit),
      queryFn: url === null ? skipToken : () => draftOperation(url, { op: 'read', headCommit }),
    }),
  )
  const result = read.data ?? null
  return {
    draft: result?.status === 'saved' ? result.draft : null,
    refusal: result?.status === 'refused' ? result : null,
    loaded: result !== null,
  }
}

/**
 * Changes to the request's draft, each resolving to a `ChangeRequestReviewDraftResult` (`saved`
 * with the draft after it, or `refused` with a reason and a sentence). Never rejects. Each one
 * updates the draft `useChangeRequestReviewDraft` shows. Submitting the review is
 * `useChangeRequestWrite`'s `submit-review`, which clears the draft.
 */
export function useChangeRequestReviewDraftActions(url: string, headCommit: string | null) {
  const queryClient = useQueryClient()
  const mutation = useMutation({
    mutationFn: (operation: ChangeRequestReviewDraftOperation) => draftOperation(url, operation),
    // React Query calls the latest render's `onSuccess`, whose head may have moved during the
    // write ("Load new commits"). The answer's `outdated` flags are the Host's for the head the
    // write named, so it goes under that head; the shown head is read again, and the write
    // resolves once that read has answered, so a field that drops its typed text then shows it.
    onSuccess: async (result, operation) => {
      if (result.status !== 'saved') return
      const askedHead = 'headCommit' in operation ? operation.headCommit : headCommit
      queryClient.setQueryData(changeRequestPageKeys.reviewDraft(url, askedHead), result)
      if (askedHead === headCommit) return
      await queryClient.invalidateQueries({
        queryKey: changeRequestPageKeys.reviewDraft(url, headCommit),
        exact: true,
      })
    },
  })
  const run = mutation.mutateAsync
  return {
    saveComment: (comment: ChangeRequestReviewDraftCommentInput) =>
      run({ op: 'save-comment', comment, headCommit }),
    deleteComment: (id: string) => run({ op: 'delete-comment', id, headCommit }),
    setBody: (body: string) => run({ op: 'set-body', body, headCommit }),
    clear: () => run({ op: 'clear' }),
    pending: mutation.isPending,
  }
}
