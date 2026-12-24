import type {
  ChangeRequestWrite,
  ChangeRequestWriteResult,
} from '@shared/types/change-request-write'
import {
  linkedChangeRequestIdentityFromUrl,
  linkedChangeRequestKey,
} from '@shared/utils/change-request-url'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { api } from '@/shared/lib/ipc'
import { ipcFailureMessage } from '@/shared/lib/ipc-error-message'
import { invalidateChangedChangeRequests } from './change-request-page-events'
import { changeRequestPageKeys } from './change-request-page-keys'

/*
 * The Pull requests page's writes (ADR 0108). One hook per request; each write names its action.
 * The desktop app confirms a merge, a close or a branch deletion itself, so the hook never asks.
 */

function keyOf(url: string) {
  const identity = linkedChangeRequestIdentityFromUrl(url)
  return identity === null ? null : linkedChangeRequestKey(identity)
}

/**
 * `write(write)` applies one `ChangeRequestWrite` to the request at `url` and resolves to its
 * `ChangeRequestWriteResult`: `done` (with the request after it, or null), `refused`,
 * `head-moved` (with the new head), `cancelled` (the person said no) or `failed`. It never
 * rejects: a call that did not reach the Host answers `failed`. After a `done` write, or a
 * submitted review, the request's reads, the lists and the figure are read again; a submitted
 * review also clears its draft (the Host does that). `pending` is true while one runs.
 */
export function useChangeRequestWrite(url: string) {
  const queryClient = useQueryClient()
  const mutation = useMutation({
    mutationFn: async (write: ChangeRequestWrite) => {
      try {
        return await api.writeChangeRequest({ url }, write)
      } catch (error) {
        const failed: ChangeRequestWriteResult = {
          status: 'failed',
          code: 'unknown',
          message: ipcFailureMessage(error, 'Could not write to this change request.'),
        }
        return failed
      }
    },
    onSuccess: async (result, write) => {
      if (result.status !== 'done' && result.status !== 'head-moved') return
      const key = keyOf(url)
      await Promise.all([
        invalidateChangedChangeRequests(queryClient, key === null ? [] : [key]),
        write.action === 'submit-review'
          ? queryClient.invalidateQueries({ queryKey: changeRequestPageKeys.reviewDrafts })
          : null,
      ])
    },
  })
  return { write: mutation.mutateAsync, pending: mutation.isPending }
}
