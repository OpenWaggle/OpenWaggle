import type { ActionManagementScope } from '@shared/types/action-management'
import type {
  PreparationOperation,
  WorkspacePreparation,
} from '@shared/types/workspace-preparation'
import { queryOptions, useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { retryFailedRead } from '@/queries/failed-read-retry'
import { api } from '@/shared/lib/ipc'
import { workspaceSetupState } from '../lib/workspace-setup-state'
import { actionQueryKey, useScopeAgentWorking } from './useNativeActions'

/** While setup or cleanup runs, poll its progress (B7/D9). */
const REFRESH_MS = 1_000
/** While the agent works a first send may birth the worktree and start its setup. */
const AGENT_WORKING_REFRESH_MS = 3_000

export function preparationRefetchInterval(
  preparation: WorkspacePreparation | null | undefined,
  agentWorking: boolean,
) {
  if (preparation?.setup.status === 'running' || preparation?.cleanup.status === 'running') {
    return REFRESH_MS
  }
  return (agentWorking ? AGENT_WORKING_REFRESH_MS : false) satisfies number | false
}
export function useWorkspacePreparation(scope: ActionManagementScope | null) {
  const client = useQueryClient()
  const queryKey = [...actionQueryKey(scope), 'preparation']
  const agentWorking = useScopeAgentWorking(scope)
  const query = useQuery(
    queryOptions({
      queryKey,
      enabled: Boolean(scope?.sessionId || scope?.workspaceId),
      refetchOnWindowFocus: true,
      refetchInterval: (current) =>
        retryFailedRead(current, preparationRefetchInterval(current.state.data, agentWorking)),
      queryFn: async () => {
        if (!scope) return null
        const result = await api.manageProjectActions({ scope, operation: { type: 'preparation' } })
        if (result.type === 'no-workspace') throw new Error(result.message)
        if (result.type !== 'preparation') throw new Error('Unexpected preparation response.')
        return result.preparation
      },
    }),
  )
  const mutation = useMutation({
    mutationFn: async (operation: Exclude<PreparationOperation, { type: 'preparation' }>) => {
      if (!scope) throw new Error('Select a Session to manage its Workspace setup.')
      const result = await api.manageProjectActions({ scope, operation })
      if (result.type !== 'preparation') throw new Error('Unexpected preparation response.')
      return result.preparation
    },
    onSuccess: (state) => {
      client.setQueryData(queryKey, state)
    },
    onSettled: () => client.invalidateQueries({ queryKey }),
  })
  return { data: query.data, error: query.error, mutation }
}

/**
 * Where the Workspace setup of the Session `sessionId` of the project `projectPath` stands
 * (`workspaceSetupState`), for a card that says so in place of what the Host reported when the
 * setup stopped a first send. Null while `projectPath` is null or the setup's state is not known.
 */
export function useSessionSetupState(sessionId: string, projectPath: string | null) {
  return workspaceSetupState(
    useWorkspacePreparation(projectPath ? { projectPath, sessionId } : null).data,
  )
}
