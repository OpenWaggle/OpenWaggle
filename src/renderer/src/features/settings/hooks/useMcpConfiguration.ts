import type {
  McpConfigFileScope,
  McpConfigurationView,
  McpServerExposure,
  McpWriteDestination,
} from '@shared/types/mcp-configuration'
import type {
  McpAddServerRequest,
  McpSignInResultView,
} from '@shared/types/mcp-configuration-operations'
import { useMutation, useMutationState, useQuery, useQueryClient } from '@tanstack/react-query'
import { useEffect, useState } from 'react'
import {
  mcpConfigurationQueryOptions,
  mcpQueryKeys,
  mcpServerStatusesQueryOptions,
} from '@/queries/mcp-configuration'
import { api } from '@/shared/lib/ipc'
import { ipcErrorMessage } from '@/shared/lib/ipc-error-message'
import { createPendingChanges, type PendingChanges } from '@/shared/lib/pending-changes'
import { useUIStore } from '@/shell/ui-store'
import { mcpServerRow, sortMcpServersByAttention } from '../lib/mcp-server-model'

/**
 * The MCP page reads and changes Pi's MCP files through the Session Host. Opening it reads the
 * files and every server's known state; only "Check connection" connects to a server.
 */

/** The servers whose "Check connection" is running. */
function useCheckingServers(projectPath: string | null) {
  const names = useMutationState({
    filters: { mutationKey: mcpQueryKeys.checks(projectPath), status: 'pending' },
    select: (mutation) => mutation.state.variables,
  })
  return new Set(names.filter((name): name is string => typeof name === 'string'))
}

/**
 * Reads every server's state again when the window regains focus: a sign-in made in a terminal
 * (`pi mcp login`) or another window shows as soon as the user switches back. Reading states
 * starts no server.
 */
function useStatusesFreshOnFocus(projectPath: string | null) {
  const queryClient = useQueryClient()
  useEffect(() => {
    const refresh = () => {
      void queryClient.invalidateQueries({ queryKey: mcpQueryKeys.statuses(projectPath) })
    }
    window.addEventListener('focus', refresh)
    return () => window.removeEventListener('focus', refresh)
  }, [queryClient, projectPath])
}

/** Server switches the Host has not answered, by project and server name. */
const serverSwitches = createPendingChanges<boolean>()

function serverSwitchKey(projectPath: string | null, name: string) {
  return JSON.stringify([projectPath, name])
}

/** The configuration with each server where the person switched it, before the Host answers. */
function withPendingSwitches(
  view: McpConfigurationView | undefined,
  projectPath: string | null,
  pending: PendingChanges<boolean>,
) {
  if (!view || pending.size === 0) return view
  return {
    ...view,
    servers: view.servers.map((server) => {
      const enabled = pending.get(serverSwitchKey(projectPath, server.name))?.value
      return enabled === undefined || enabled === server.enabled ? server : { ...server, enabled }
    }),
  }
}

/** The merged configuration and what is known about each server's state. */
export function useMcpConfiguration(projectPath: string | null) {
  const configuration = useQuery(mcpConfigurationQueryOptions(projectPath))
  const statuses = useQuery(mcpServerStatusesQueryOptions(projectPath))
  const pending = serverSwitches.usePendingChanges()
  useStatusesFreshOnFocus(projectPath)
  const checking = useCheckingServers(projectPath)
  const known = new Map((statuses.data ?? []).map((status) => [status.name, status]))
  const view = withPendingSwitches(configuration.data, projectPath, pending)
  // A server switched on is "Not checked yet" until the Host answers: its last known state may
  // say connected, which the Host has not said of it since.
  const turningOn = (name: string) =>
    pending.get(serverSwitchKey(projectPath, name))?.value === true
  const rows = sortMcpServersByAttention(
    (view?.servers ?? []).map((server) =>
      mcpServerRow(
        server,
        turningOn(server.name) ? undefined : known.get(server.name),
        checking.has(server.name),
      ),
    ),
  )
  const failure = configuration.error ?? statuses.error
  return {
    view: view ?? null,
    rows,
    isLoading: configuration.isPending || statuses.isPending,
    isFetching: configuration.isFetching || statuses.isFetching,
    loadError: failure ? ipcErrorMessage(failure) : null,
  }
}

interface ChangeVariables {
  readonly run: () => Promise<McpConfigurationView>
}

/** Configuration changes. Each answers with the files as they are afterwards. */
export function useMcpConfigurationActions(projectPath: string | null) {
  const queryClient = useQueryClient()
  const [error, setError] = useState<string | null>(null)
  const change = useMutation({
    mutationFn: (variables: ChangeVariables) => variables.run(),
    onMutate: () => setError(null),
    onError: (failure) => setError(ipcErrorMessage(failure)),
    onSuccess: async (view) => {
      queryClient.setQueryData(mcpQueryKeys.configuration(projectPath), view)
      await queryClient.invalidateQueries({ queryKey: mcpQueryKeys.statuses(projectPath) })
    },
  })
  // The one action that connects; the Host remembers the result as the server's last check.
  const check = useMutation({
    mutationKey: mcpQueryKeys.checks(projectPath),
    mutationFn: (name: string) => api.inspectMcpServer({ projectPath, name }),
    onMutate: () => setError(null),
    onError: (failure) => setError(ipcErrorMessage(failure)),
    onSettled: () =>
      queryClient.invalidateQueries({ queryKey: mcpQueryKeys.statuses(projectPath) }),
  })
  const apply = async (variables: ChangeVariables) => {
    try {
      await change.mutateAsync(variables)
      return true
    } catch {
      return false
    }
  }
  /**
   * The switch moves at the click; the server's state stays unclaimed until the Host answers. A
   * refusal puts back only this server, with a toast and the inline error.
   */
  const setEnabled = (name: string, enabled: boolean, target: 'server' | 'project' = 'server') => {
    setError(null)
    return serverSwitches.change(serverSwitchKey(projectPath, name), enabled, {
      send: async () => {
        const view = await api.setMcpServerEnabled({ projectPath, name, enabled, target })
        queryClient.setQueryData(mcpQueryKeys.configuration(projectPath), view)
      },
      reread: () =>
        Promise.all([
          queryClient.invalidateQueries({ queryKey: mcpQueryKeys.configuration(projectPath) }),
          queryClient.invalidateQueries({ queryKey: mcpQueryKeys.statuses(projectPath) }),
        ]),
      onFailure: (failure) => {
        const reason = ipcErrorMessage(failure)
        setError(reason)
        useUIStore
          .getState()
          .showToast(`Could not turn ${enabled ? 'on' : 'off'} ${name}: ${reason}`, 'error')
      },
    })
  }

  return {
    error,
    clearError: () => setError(null),
    pending: change.isPending,
    setEnabled,
    setExposure: (
      name: string,
      input: {
        readonly exposure?: McpServerExposure
        readonly toolExposure?: Readonly<Record<string, McpServerExposure | null>>
      },
    ) => apply({ run: () => api.setMcpServerExposure({ projectPath, name, ...input }) }),
    addServer: (request: Omit<McpAddServerRequest, 'projectPath'>) =>
      apply({ run: () => api.addMcpServer({ projectPath, ...request }) }),
    removeServer: (name: string) =>
      apply({ run: () => api.removeMcpServer({ projectPath, name }) }),
    /** Removes only the orphaned override the view reported in `fileId`. */
    removeOrphanedOverride: (name: string, fileId: McpWriteDestination) =>
      apply({
        run: () => api.removeMcpServer({ projectPath, name, orphanedOverride: { fileId } }),
      }),
    installCatalogServer: (catalogName: string, scope: McpConfigFileScope) =>
      apply({ run: () => api.installMcpCatalogServer({ projectPath, catalogName, scope }) }),
    /** "Check connection": connects to the server, lists its tools, and disconnects. */
    recheck: (name: string) => check.mutate(name),
  }
}

/** Host-owned OAuth sign-in and sign-out, shared with `openwaggle mcp login|logout`. */
export function useMcpSignIn(projectPath: string | null, name: string) {
  const queryClient = useQueryClient()
  const [error, setError] = useState<string | null>(null)
  const [result, setResult] = useState<McpSignInResultView | null>(null)
  const refreshState = () =>
    queryClient.invalidateQueries({ queryKey: mcpQueryKeys.statuses(projectPath) })
  const signIn = useMutation({
    mutationFn: () => api.signInMcpServer({ projectPath, name }),
    onMutate: () => {
      setError(null)
      setResult(null)
    },
    onError: (failure) => setError(ipcErrorMessage(failure)),
    onSuccess: async (next) => {
      setResult(next)
      await refreshState()
    },
  })
  const signOut = useMutation({
    mutationFn: () => api.signOutMcpServer({ projectPath, name }),
    onMutate: () => {
      setError(null)
      setResult(null)
    },
    onError: (failure) => setError(ipcErrorMessage(failure)),
    onSuccess: refreshState,
  })
  return {
    error,
    result,
    pending: signIn.isPending || signOut.isPending,
    signIn: () => signIn.mutate(),
    signOut: () => signOut.mutate(),
  }
}
