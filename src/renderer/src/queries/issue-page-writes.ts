import type { SessionId } from '@shared/types/brand'
import type {
  IssueCreateRequest,
  IssueCreateResult,
  IssueSectionRead,
  IssueWrite,
  IssueWriteResult,
} from '@shared/types/issue-page'
import type { IssueDetail } from '@shared/types/issue-tracker'
import type { LinkIssueResult, UnlinkIssueResult } from '@shared/types/linked-issue'
import { type QueryClient, useMutation, useQueryClient } from '@tanstack/react-query'
import { api } from '@/shared/lib/ipc'
import { ipcErrorMessage } from '@/shared/lib/ipc-error-message'
import { createRendererLogger } from '@/shared/lib/logger'
import { useUIStore } from '@/shell/ui-store'
import { refetchIssueFresh } from './issue-page'
import { detailAfterWrite } from './issue-detail-merge'
import { issuePageKeys } from './issue-page-keys'

const logger = createRendererLogger('issue-page-writes')

function updateCachedDetail(queryClient: QueryClient, url: string, detail: IssueDetail) {
  queryClient.setQueryData<IssueSectionRead>(issuePageKeys.section(url, 'detail'), (cached) => {
    if (cached?.section !== 'detail' || !cached.outcome.ok) return cached
    const updated: IssueSectionRead = {
      section: 'detail',
      outcome: {
        ...cached.outcome,
        value: {
          detail: detailAfterWrite(cached.outcome.value.detail, detail),
          permissions: cached.outcome.value.permissions,
          capabilities: cached.outcome.value.capabilities,
          projectPath: cached.outcome.value.projectPath,
        },
      },
    }
    return updated
  })
}

export function useIssueWrite(url: string) {
  const queryClient = useQueryClient()
  const showNoticeToast = useUIStore((state) => state.showNoticeToast)
  const mutation = useMutation({
    mutationFn: async (write: IssueWrite) => {
      try {
        return await api.writeIssue({ url }, write)
      } catch (error) {
        logger.warn('An issue write rejected', {
          action: write.action,
          error: ipcErrorMessage(error),
        })
        const failed: IssueWriteResult = {
          status: 'failed',
          code: 'unknown',
          message: 'OpenWaggle could not tell whether this change was saved. Check the issue.',
        }
        return failed
      }
    },
    onSuccess: async (result) => {
      if (result.status !== 'done') return
      if (result.notice !== undefined) showNoticeToast(result.notice)
      if (result.detail !== undefined && result.detail !== null) {
        updateCachedDetail(queryClient, url, result.detail)
      }
      await refetchIssueFresh(queryClient, url)
      void queryClient.invalidateQueries({ queryKey: issuePageKeys.lists })
    },
  })
  return { write: mutation.mutateAsync, pending: mutation.isPending }
}

export function useIssueCreate() {
  const queryClient = useQueryClient()
  const showNoticeToast = useUIStore((state) => state.showNoticeToast)
  const mutation = useMutation({
    mutationFn: async (request: IssueCreateRequest) => {
      try {
        return await api.createIssue(request)
      } catch (error) {
        logger.warn('Creating an issue rejected', { error: ipcErrorMessage(error) })
        const failed: IssueCreateResult = {
          status: 'failed',
          code: 'unknown',
          message: ipcErrorMessage(error),
        }
        return failed
      }
    },
    onSuccess: (result) => {
      if (result.status !== 'done') return
      if (result.notice !== undefined) showNoticeToast(result.notice)
      void queryClient.invalidateQueries({ queryKey: issuePageKeys.lists })
      void queryClient.invalidateQueries({ queryKey: issuePageKeys.linkedSessionsRoot })
    },
  })
  return { create: mutation.mutateAsync, pending: mutation.isPending }
}

export function useIssueLinkActions() {
  const queryClient = useQueryClient()
  const link = async (sessionId: SessionId, url: string) => {
    try {
      const result: LinkIssueResult = await api.linkIssue(sessionId, { url })
      await queryClient.invalidateQueries({ queryKey: issuePageKeys.linkedSessionsRoot })
      return result
    } catch (error) {
      const refused: LinkIssueResult = {
        status: 'refused',
        reason: 'invalid-url',
        message: ipcErrorMessage(error),
      }
      return refused
    }
  }
  const unlink = async (sessionId: SessionId, url: string) => {
    try {
      const result: UnlinkIssueResult = await api.unlinkIssue(sessionId, { url })
      await queryClient.invalidateQueries({ queryKey: issuePageKeys.linkedSessionsRoot })
      return result
    } catch (error) {
      logger.warn('Failed to unlink issue from session', { error: ipcErrorMessage(error) })
      const notLinked: UnlinkIssueResult = { status: 'not-linked' }
      return notLinked
    }
  }
  return { link, unlink }
}
