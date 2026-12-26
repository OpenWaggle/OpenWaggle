import type { WorkOnChangeRequestResult } from '@shared/types/change-request-work-on'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { api } from '@/shared/lib/ipc'
import { ipcFailureMessage } from '@/shared/lib/ipc-error-message'
import { changeRequestPageKeys } from './change-request-page-keys'

/*
 * "Work on this" (story 44, ADR 0108): a new Session whose managed worktree is on the request's
 * branch, with the request linked to it.
 */

/**
 * `start(url)` resolves to a `WorkOnChangeRequestResult`: `started` with the Session id, its
 * project and branch, or `refused` with a reason and a sentence that says what to do. Never
 * rejects. The screen opens the Session itself.
 */
export function useWorkOnChangeRequest() {
  const queryClient = useQueryClient()
  const mutation = useMutation({
    mutationFn: async (url: string) => {
      try {
        return await api.workOnChangeRequest({ url })
      } catch (error) {
        const refused: WorkOnChangeRequestResult = {
          status: 'refused',
          reason: 'unsupported',
          message: ipcFailureMessage(error, 'Could not start work on this change request.'),
        }
        return refused
      }
    },
    onSuccess: (result) =>
      result.status === 'started'
        ? queryClient.invalidateQueries({ queryKey: changeRequestPageKeys.linkedSessionsRoot })
        : undefined,
  })
  return { start: mutation.mutateAsync, pending: mutation.isPending }
}
