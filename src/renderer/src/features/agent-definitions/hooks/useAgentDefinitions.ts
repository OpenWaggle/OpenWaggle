import type { AgentDefinitionDisplayItem } from '@shared/types/agent-definition'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { useState } from 'react'
import {
  agentDefinitionPreviewQueryOptions,
  agentDefinitionsQueryOptions,
} from '@/queries/agent-definitions'
import { queryKeys } from '@/queries/query-keys'
import { api } from '@/shared/lib/ipc'
import { ipcErrorMessage } from '@/shared/lib/ipc-error-message'
import { createPendingChanges, type PendingChanges } from '@/shared/lib/pending-changes'
import { useUIStore } from '@/shell/ui-store'

/** Agent definition switches the Host has not answered, by project and name. */
const agentSwitches = createPendingChanges<boolean>()

function agentSwitchKey(projectPath: string, name: string) {
  return JSON.stringify([projectPath, name])
}

/** The definitions with each switch where the person put it, before the Host answers. */
function withPendingSwitches(
  items: readonly AgentDefinitionDisplayItem[],
  projectPath: string | null,
  pending: PendingChanges<boolean>,
) {
  if (projectPath === null || pending.size === 0) return items
  return items.map((item) => {
    const enabled = pending.get(agentSwitchKey(projectPath, item.name))?.value
    return enabled === undefined || enabled === item.enabled ? item : { ...item, enabled }
  })
}

export function useAgentDefinitions(projectPath: string | null) {
  const queryClient = useQueryClient()
  const [explicitName, setExplicitName] = useState<string | null>(null)
  const [toggleFailure, setToggleFailure] = useState<{
    readonly projectPath: string
    readonly error: Error
  } | null>(null)
  const listQuery = useQuery(agentDefinitionsQueryOptions(projectPath))
  const items = withPendingSwitches(
    listQuery.data ?? [],
    projectPath,
    agentSwitches.usePendingChanges(),
  )
  const selectedName = items.some((item) => item.name === explicitName)
    ? explicitName
    : (items[0]?.name ?? null)
  const previewQuery = useQuery(agentDefinitionPreviewQueryOptions(projectPath, selectedName))

  /**
   * The switch moves at the click. A refusal puts back only this definition, with a toast and the
   * inline error; the list is read again, in the project the click was in, once the last click
   * on the definition has settled.
   */
  const toggleAgent = (name: string, enabled: boolean) => {
    if (!projectPath) return
    const clickedProjectPath = projectPath
    setToggleFailure(null)
    void agentSwitches.change(agentSwitchKey(clickedProjectPath, name), enabled, {
      send: () => api.setAgentDefinitionEnabled(clickedProjectPath, name, enabled),
      reread: () =>
        queryClient.invalidateQueries(
          { queryKey: queryKeys.agentDefinitions(clickedProjectPath), exact: true },
          { throwOnError: true },
        ),
      onFailure: (failure) => {
        const reason = ipcErrorMessage(failure)
        setToggleFailure({ projectPath: clickedProjectPath, error: new Error(reason) })
        useUIStore
          .getState()
          .showToast(`Could not turn ${enabled ? 'on' : 'off'} ${name}: ${reason}`, 'error')
      },
    })
  }

  return {
    items,
    selectedName,
    selectAgent: setExplicitName,
    previewMarkdown: previewQuery.data?.markdown ?? '',
    isLoading: listQuery.isPending,
    isRefreshing: listQuery.isFetching || previewQuery.isFetching,
    isPreviewLoading: previewQuery.isPending,
    error:
      listQuery.error ??
      previewQuery.error ??
      (toggleFailure?.projectPath === projectPath ? toggleFailure.error : null),
    refresh: async () => {
      await queryClient.invalidateQueries({
        queryKey: queryKeys.agentDefinitions(projectPath),
        exact: true,
      })
      await queryClient.invalidateQueries({
        queryKey: queryKeys.agentDefinitionPreview(projectPath, selectedName),
        exact: true,
      })
    },
    toggleAgent,
  }
}
