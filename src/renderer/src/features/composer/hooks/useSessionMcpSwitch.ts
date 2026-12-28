import { useQuery, useQueryClient } from '@tanstack/react-query'
import { mcpQueryKeys, sessionMcpEnabledQueryOptions } from '@/queries/mcp-configuration'
import { api } from '@/shared/lib/ipc'
import { ipcErrorMessage } from '@/shared/lib/ipc-error-message'
import { createPendingChanges } from '@/shared/lib/pending-changes'
import { useUIStore } from '@/shell/ui-store'

/** Session MCP switches the Host has not answered, by Session id. */
const sessionMcpSwitches = createPendingChanges<boolean>()

/**
 * A Session's MCP switch (ADR 0051). Every Session uses the configured MCP servers until it is
 * switched off; its next Run reads the switch, and switching off closes its servers. The switch
 * moves at the click; a refusal puts it back with a toast.
 */
export function useSessionMcpSwitch(sessionId: string) {
  const queryClient = useQueryClient()
  const state = useQuery(sessionMcpEnabledQueryOptions(sessionId))
  const pendingEnabled = sessionMcpSwitches.usePendingValue(sessionId)
  const queryKey = mcpQueryKeys.sessionEnabled(sessionId)
  return {
    // On until the Host says otherwise, as every Session starts.
    enabled: pendingEnabled ?? state.data ?? true,
    pending: state.isPending,
    setEnabled: (enabled: boolean) => {
      void sessionMcpSwitches.change(sessionId, enabled, {
        send: async () => {
          const answer = await api.setSessionMcpEnabled({ sessionId, enabled })
          queryClient.setQueryData(queryKey, answer)
        },
        reread: () => queryClient.invalidateQueries({ queryKey, exact: true }),
        onFailure: (failure) =>
          useUIStore
            .getState()
            .showToast(
              `Could not change MCP for this Session: ${ipcErrorMessage(failure)}`,
              'error',
            ),
      })
    },
  }
}
