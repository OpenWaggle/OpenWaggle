import type { ChangeRequestDetail } from '@shared/types/change-request-hosted'
import type {
  ChangeRequestWrite,
  ChangeRequestWriteResult,
} from '@shared/types/change-request-write'
import type { ChangeRequestSectionRead } from '@shared/types/linked-change-request'
import {
  linkedChangeRequestIdentityFromUrl,
  linkedChangeRequestKey,
} from '@shared/utils/change-request-url'
import { type QueryClient, useMutation, useQueryClient } from '@tanstack/react-query'
import { api } from '@/shared/lib/ipc'
import { ipcFailureMessage } from '@/shared/lib/ipc-error-message'
import { noteCheckRerun } from './change-request-check-reruns'
import {
  invalidateChangeRequestLists,
  invalidateChangeRequestReads,
} from './change-request-page-events'
import { changeRequestPageKeys } from './change-request-page-keys'
import { changeRequestQueryKeys } from './linked-change-request-keys'

/*
 * The Pull requests page's writes (ADR 0108). One hook per request; each write names its action.
 * The desktop app confirms a merge, a close or a branch deletion itself, so the hook never asks.
 */

function keyOf(url: string) {
  const identity = linkedChangeRequestIdentityFromUrl(url)
  return identity === null ? null : linkedChangeRequestKey(identity)
}

/**
 * Shows the request a write answered at once, in the detail the page read, keeping that read's
 * permissions, capabilities and project; the reads that follow replace it. A detail not read yet
 * stays unread: the write's answer lacks what the page's detail adds.
 */
function showWrittenDetail(queryClient: QueryClient, url: string, detail: ChangeRequestDetail) {
  queryClient.setQueryData<ChangeRequestSectionRead>(
    changeRequestPageKeys.section(url, 'detail', 'detail'),
    (read) =>
      read?.section === 'detail' && read.outcome.ok
        ? { ...read, outcome: { ...read.outcome, value: { ...read.outcome.value, detail } } }
        : read,
  )
}

/**
 * `write(write)` applies one `ChangeRequestWrite` to the request at `url` and resolves to its
 * `ChangeRequestWriteResult`: `done` (with the request after it, or null), `refused`,
 * `head-moved` (with the new head), `cancelled` (the person said no) or `failed`. It never
 * rejects: a call that did not reach the Host answers `failed`. After a `done` or `head-moved`
 * write, the request's shown reads are read again before `write` resolves, so a screen shows the
 * write as it finishes; the lists, the figure and, after a submitted review, its draft (which the
 * Host clears) are read again after it resolves. A `done` write's `detail` shows in
 * `useChangeRequestDetail` at once. After a `done` re-run, the shown detail reads the checks
 * again about 5 s and 15 s later (`useChangeRequestDetailChecks`). `pending` is true while one
 * runs.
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
      if (result.status === 'done' && result.detail !== null) {
        showWrittenDetail(queryClient, url, result.detail)
      }
      if (result.status === 'done' && write.action === 'rerun-checks') {
        const shown = queryClient.getQueryData(changeRequestQueryKeys.changeRequestChecks(url))
        noteCheckRerun(url, write.checkIds, shown)
      }
      // The lists and the figure are host-wide searches, one to two and a half seconds: they are
      // read again after the write answers, not before.
      void invalidateChangeRequestLists(queryClient)
      if (write.action === 'submit-review') {
        void queryClient.invalidateQueries({ queryKey: changeRequestPageKeys.reviewDrafts })
      }
      const key = keyOf(url)
      await invalidateChangeRequestReads(queryClient, key === null ? [] : [key])
    },
  })
  return { write: mutation.mutateAsync, pending: mutation.isPending }
}
