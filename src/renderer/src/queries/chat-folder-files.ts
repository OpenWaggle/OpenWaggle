import type { SessionId } from '@shared/types/brand'
import { queryOptions } from '@tanstack/react-query'
import { api } from '@/shared/lib/ipc'
import { queryKeys } from './query-keys'

/**
 * The files in the Chat folder a Session works in or owns, for the header's Files button (ADR
 * 0076). `binding` names where the Session works now, so a Chat moved to a project reads again.
 */
export function chatFolderFilesQueryOptions(sessionId: SessionId | null, binding: string | null) {
  return queryOptions({
    queryKey: queryKeys.chatFolderFiles(sessionId, binding),
    enabled: sessionId !== null,
    queryFn: () => {
      if (sessionId === null) throw new Error('A Session is required to list its Chat folder.')
      return api.getChatFolderFiles(sessionId)
    },
  })
}
