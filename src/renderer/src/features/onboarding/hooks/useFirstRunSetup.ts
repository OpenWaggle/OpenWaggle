import type { AgentDefinitionImportPlan } from '@shared/types/agent-definition-management'
import type { McpImportCandidateView } from '@shared/types/mcp-configuration-operations'
import { queryOptions, useQuery, useQueryClient } from '@tanstack/react-query'
import { useState } from 'react'
import { usePreferencesStore } from '@/features/settings'
import { mcpImportPreviewQueryOptions, mcpQueryKeys } from '@/queries/mcp-configuration'
import { api } from '@/shared/lib/ipc'
import { ipcFailureMessage } from '@/shared/lib/ipc-error-message'
import { createRendererLogger } from '@/shared/lib/logger'

const logger = createRendererLogger('onboarding/first-run-setup')

/** A found server the dialog offers: not imported yet, or its name taken (it is then renamed). */
function offered(candidate: McpImportCandidateView) {
  return candidate.status === 'new' || candidate.status === 'name-taken'
}

/** Agent definitions are found again whenever the dialog opens, never cached across windows. */
const AGENT_IMPORTS_QUERY_KEY = ['firstRunAgentDefinitionImports'] as const

function agentImportsQueryOptions() {
  return queryOptions({
    queryKey: AGENT_IMPORTS_QUERY_KEY,
    queryFn: () => api.discoverAgentDefinitionImports(),
    staleTime: 0,
  })
}

/** A found agent the dialog offers: one that installs as a new user-scope definition. */
function offeredAgent(plan: AgentDefinitionImportPlan) {
  return plan.status === 'ready' && plan.document !== undefined
}

/** The key that tells found items apart: an MCP fingerprint or an agent file's path. */
function agentKey(plan: AgentDefinitionImportPlan) {
  return `agent:${plan.sourcePath}`
}

/**
 * The Bring your setup page (docs/specs/first-run-onboarding.md): MCP servers and agent
 * definitions found in other tools' files, and the approval mode new Sessions start with. Every
 * server is checked until the person unchecks it. An agent whose translation needs review starts
 * unchecked, so an agent that lost a limit in translation is installed only after the person read
 * why. Servers go to OpenWaggle's global file and agents to the user scope, so both work in every
 * project.
 */
export function useFirstRunSetup() {
  const queryClient = useQueryClient()
  const preview = useQuery(mcpImportPreviewQueryOptions(null, true))
  const agentPreview = useQuery(agentImportsQueryOptions())
  /** What the person changed from the starting state: a server's fingerprint or an agent's key. */
  const [toggled, setToggled] = useState<ReadonlySet<string>>(new Set())
  const [importing, setImporting] = useState(false)
  const [failure, setFailure] = useState<string | null>(null)
  const authorizationMode = usePreferencesStore((state) => state.settings.defaultAuthorizationMode)
  const setAuthorizationMode = usePreferencesStore((state) => state.setDefaultAuthorizationMode)

  const servers = (preview.data?.candidates ?? []).filter(offered)
  const agents = (agentPreview.data?.plans ?? []).filter(offeredAgent)
  const isServerChecked = (fingerprint: string) => !toggled.has(fingerprint)
  const isAgentChecked = (plan: AgentDefinitionImportPlan) =>
    plan.needsReview === toggled.has(agentKey(plan))
  const checkedServers = servers.filter((server) => isServerChecked(server.fingerprint))
  const checkedAgents = agents.filter(isAgentChecked)

  function toggle(key: string) {
    setToggled((current) => {
      const next = new Set(current)
      if (next.has(key)) next.delete(key)
      else next.add(key)
      return next
    })
  }

  async function importServers() {
    if (checkedServers.length === 0) return
    const result = await api.applyMcpImports({
      projectPath: null,
      fingerprints: checkedServers.map((server) => server.fingerprint),
      target: 'global',
      conflictPolicy: 'rename',
    })
    queryClient.setQueryData(mcpQueryKeys.configuration(null), result.view)
    await queryClient.invalidateQueries({ queryKey: mcpQueryKeys.imports(null) })
  }

  /** Each agent installs on its own, so one that changed since it was found fails alone. */
  async function importAgents() {
    const results = await Promise.allSettled(
      checkedAgents.map((plan) =>
        api.manageAgentDefinitions({
          operation: 'import-apply',
          sourcePath: plan.sourcePath,
          sourceTool: plan.sourceTool,
          ...(plan.sourceName === undefined ? {} : { sourceName: plan.sourceName }),
          targetScope: 'user',
          expectedSourceDigest: plan.sourceDigest,
        }),
      ),
    )
    const failed = results.flatMap((result, index) => {
      const plan = checkedAgents[index]
      return result.status === 'rejected' && plan
        ? [ipcFailureMessage(result.reason, `Could not import ${agentName(plan)}.`)]
        : []
    })
    await queryClient.invalidateQueries({ queryKey: AGENT_IMPORTS_QUERY_KEY })
    if (failed.length > 0) throw new Error(failed.join(' '))
  }

  /** Imports what is checked; false, with the reason shown, when an import failed. */
  async function importChecked() {
    if (checkedServers.length + checkedAgents.length === 0) return true
    setImporting(true)
    setFailure(null)
    try {
      await importServers()
      await importAgents()
      return true
    } catch (cause) {
      setFailure(ipcFailureMessage(cause, 'Could not import your setup.'))
      return false
    } finally {
      setImporting(false)
    }
  }

  return {
    loading: preview.isPending || agentPreview.isPending,
    servers,
    isServerChecked,
    toggleServer: toggle,
    agents,
    isAgentChecked,
    toggleAgent: (plan: AgentDefinitionImportPlan) => toggle(agentKey(plan)),
    checkedCount: checkedServers.length + checkedAgents.length,
    importing,
    failure,
    importChecked,
    authorizationMode,
    setAuthorizationMode: (mode: typeof authorizationMode) => {
      setAuthorizationMode(mode).catch((error: unknown) => {
        logger.warn('Failed to save the approval mode', { error: String(error) })
      })
    },
  }
}

/** The name an agent installs under, as the dialog shows it. */
export function agentName(plan: AgentDefinitionImportPlan) {
  return plan.document?.name ?? plan.sourceName ?? plan.sourcePath
}
