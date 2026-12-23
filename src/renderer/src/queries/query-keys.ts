import type { SessionId } from '@shared/types/brand'

export function extensionPackagesQueryKey(projectPath: string | null) {
  return ['extensionPackages', projectPath] as const
}

export const queryKeys = {
  /** Every Project Actions query; a Host Session-state change refreshes them (B7/D9). */
  projectActions: ['native-actions'] as const,
  wagglePresets: (projectPath: string | null) => ['wagglePresets', projectPath] as const,
  lineups: (projectPath: string | null) => ['lineups', projectPath] as const,
  parallelWaggleDefaults: ['parallelWaggleDefaults'] as const,
  /** Which Lineup is the default, for a scope: the person's own, or an open project's too. */
  defaultLineups: (projectPath: string | null) => ['defaultLineups', projectPath] as const,
  /** The Host-owned Parallel Waggle groups; the sessionless `parallel-waggle-group-changed` event keeps it current. */
  parallelWaggleGroups: ['parallelWaggleGroups'] as const,
  /** The Sessions a member row holds, active or as history: a group's event changes it too. */
  parallelWaggleHeldSessions: ['parallelWaggleHeldSessions'] as const,
  archivedSessions: ['archivedSessions'] as const,
  /** The Archived items page; each query appends its filter and sort. */
  archivedItems: ['archivedItems'] as const,
  sessionHives: ['sessionHives'] as const,
  sessionHive: (id: SessionId) => ['sessionHives', id] as const,
  /** Nested under the Hive root so the shared Hive event subscription refreshes it too. */
  sessionHiveTree: (id: SessionId) => ['sessionHives', id, 'tree'] as const,
  extensionPackages: extensionPackagesQueryKey,
  sessions: ['sessions'] as const,
  /** The GUI process's build or environment opt-out; fixed for the process's life. */
  usageStatisticsBlock: ['usageStatisticsBlock'] as const,
  /** Whether the Welcome screen asks the optional onboarding question. */
  usageStatisticsHeardFromQuestion: (usageStatisticsEnabled: boolean) =>
    ['usageStatisticsHeardFromQuestion', usageStatisticsEnabled] as const,
  session: (id: SessionId | null) => ['session', id] as const,
  skills: (projectPath: string | null) => ['skills', projectPath] as const,
  extensionCommands: (
    sessionId: SessionId | null,
    model: string | null,
    projectPath: string | null = null,
  ) => ['extensionCommands', sessionId, model, projectPath] as const,
  agentDefinitions: (projectPath: string | null) => ['agentDefinitions', projectPath] as const,
  agentDefinitionPreview: (projectPath: string | null, name: string | null) =>
    ['agentDefinitionPreview', projectPath, name] as const,
  skillPreview: (projectPath: string | null, skillId: string | null) =>
    ['skillPreview', projectPath, skillId] as const,
  workspaceFiles: (projectPath: string | null, query: string, limit: number) =>
    ['workspaceFiles', projectPath, query, limit] as const,
  workspaceContent: (projectPath: string | null, query: string, limit: number) =>
    ['workspaceContent', projectPath, query, limit] as const,
  workspaceFile: (projectPath: string | null, relativePath: string | null) =>
    ['workspaceFile', projectPath, relativePath] as const,
  chatFolderFiles: (sessionId: SessionId | null, binding: string | null) =>
    ['chatFolderFiles', sessionId, binding] as const,
  /** Prefix of every source-control query; a configuration change invalidates all of them. */
  sourceControl: ['sourceControl'] as const,
  sourceControlHosts: ['sourceControl', 'hosts'] as const,
  changeRequestOpenDestination: (projectPath: string | null) =>
    ['sourceControl', 'openDestination', projectPath] as const,
  /** Prefix of every Change request inspector query. */
  changeRequestPanels: ['change-request-panel'] as const,
  /** Prefix of every Linked change request query; `session-change-requests-changed` refreshes them. */
  linkedChangeRequests: ['linkedChangeRequests'] as const,
  sessionLinkedChangeRequests: (sessionId: SessionId | null) =>
    ['linkedChangeRequests', 'session', sessionId] as const,
  /** Sorted ids, or null for the most recently updated Sessions. */
  linkedChangeRequestSummaries: (sessionIds: readonly SessionId[] | null) =>
    ['linkedChangeRequests', 'summaries', sessionIds] as const,
  /** Prefix of the reads of one change request by its canonical URL. */
  changeRequestReads: ['changeRequestReads'] as const,
  changeRequestChecks: (url: string) => ['changeRequestReads', url, 'checks'] as const,
  changeRequestConversation: (url: string) => ['changeRequestReads', url, 'conversation'] as const,
}
