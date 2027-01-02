import type { WorkOnIssueResult } from '@shared/types/issue-work-on'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { api } from '@/shared/lib/ipc'
import { ipcFailureMessage } from '@/shared/lib/ipc-error-message'
import { issuePageKeys } from './issue-page-keys'

/*
 * "Work on this" for an issue (#702, PR #834): a new Session in the issue's project, with the
 * issue linked to it.
 */

/**
 * `start(url)` resolves to a `WorkOnIssueResult`: `started` with the Session id and its project, or
 * `refused` with a reason and a sentence that says what to do. Never rejects. The screen opens the
 * Session and seeds its composer itself.
 */
export function useWorkOnIssue() {
  const queryClient = useQueryClient()
  const mutation = useMutation({
    mutationFn: async (url: string) => {
      try {
        return await api.workOnIssue({ url })
      } catch (error) {
        const refused: WorkOnIssueResult = {
          status: 'refused',
          reason: 'unsupported',
          message: ipcFailureMessage(error, 'Could not start work on this issue.'),
        }
        return refused
      }
    },
    onSuccess: (result) =>
      result.status === 'started'
        ? queryClient.invalidateQueries({ queryKey: issuePageKeys.linkedSessionsRoot })
        : undefined,
  })
  return { start: mutation.mutateAsync, pending: mutation.isPending }
}
