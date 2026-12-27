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
import { getChangeRequestTerminology } from '@shared/utils/source-control-presentation'
import { type QueryClient, useMutation, useQueryClient } from '@tanstack/react-query'
import { api } from '@/shared/lib/ipc'
import { useUIStore } from '@/shell/ui-store'
import { ipcErrorMessage } from '@/shared/lib/ipc-error-message'
import { createRendererLogger } from '@/shared/lib/logger'
import { noteCheckRerun } from './change-request-check-reruns'
import { invalidateChangeRequestLists, readChangeRequestsNow } from './change-request-page-events'
import { changeRequestPageKeys } from './change-request-page-keys'
import { changeRequestQueryKeys } from './linked-change-request-keys'

/*
 * The Pull requests page's writes (ADR 0108). One hook per request; each write names its action.
 * The desktop app confirms a merge, a close or a branch deletion itself, so the hook never asks.
 */

const logger = createRendererLogger('change-request-write')

/**
 * A write whose call rejected: an unattached Host, an argument the Host could not decode, or a
 * connection lost after the person confirmed. Whether the host applied it cannot be told. It
 * names the request as its host does: "merge request" on GitLab.
 */
function unknownOutcome(url: string) {
  const provider = linkedChangeRequestIdentityFromUrl(url)?.provider
  const outcome: ChangeRequestWriteResult = {
    status: 'failed',
    code: 'unknown',
    message: `OpenWaggle could not tell whether this was done. Check the ${getChangeRequestTerminology(provider).singular}.`,
  }
  return outcome
}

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
 * rejects: a call that rejected answers `failed` with "OpenWaggle could not tell whether this was
 * done", and the request, the lists and the figure are read again, as it may have been. After a
 * `done` or `head-moved` write, the request's shown reads are read again at once, before `write`
 * resolves, so a screen shows the write as it finishes; the Host's events for the write that
 * land while that round runs or just after join one more round (`change-request-read-rounds`).
 * After a submitted review its draft (which the Host clears) is read again too. The lists and the
 * figure are read again once, on the Host's `change-requests-changed` for the write, which the
 * Host publishes for every done write (`useChangeRequestPageEvents`). A `done` write's `detail`
 * shows in `useChangeRequestDetail` at once, and its `notice` (a comment the host holds for a
 * maintainer to review) in a toast. After a `done` re-run, whatever shows the checks
 * reads them again about 5 s and 15 s later (`useCheckRerunReads`). `pending` is true while one
 * runs.
 */
export function useChangeRequestWrite(url: string) {
  const queryClient = useQueryClient()
  const showNoticeToast = useUIStore((state) => state.showNoticeToast)
  const mutation = useMutation({
    mutationFn: async (write: ChangeRequestWrite) => {
      try {
        return await api.writeChangeRequest({ url }, write)
      } catch (error) {
        logger.warn('A change request write rejected', {
          action: write.action,
          error: ipcErrorMessage(error),
        })
        const key = keyOf(url)
        void invalidateChangeRequestLists(queryClient)
        await readChangeRequestsNow(queryClient, key === null ? [] : [key])
        return unknownOutcome(url)
      }
    },
    onSuccess: async (result, write) => {
      if (result.status !== 'done' && result.status !== 'head-moved') return
      // The only word that a host held a comment or rebased: 8 s, as long as an action toast.
      if (result.status === 'done' && result.notice !== undefined) showNoticeToast(result.notice)
      if (result.status === 'done' && result.detail !== null) {
        showWrittenDetail(queryClient, url, result.detail)
      }
      if (result.status === 'done' && write.action === 'rerun-checks') {
        const shown = queryClient.getQueryData(changeRequestQueryKeys.changeRequestChecks(url))
        // A check the host refused while it re-ran the others is not re-running: hold only the rest.
        const refused = new Set(result.notRerun?.map((check) => check.checkId))
        noteCheckRerun(
          url,
          write.checkIds.filter((id) => !refused.has(id)),
          shown,
        )
      }
      if (write.action === 'submit-review') {
        void queryClient.invalidateQueries({ queryKey: changeRequestPageKeys.reviewDrafts })
      }
      const key = keyOf(url)
      await readChangeRequestsNow(queryClient, key === null ? [] : [key])
    },
  })
  return { write: mutation.mutateAsync, pending: mutation.isPending }
}
