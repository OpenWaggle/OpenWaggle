import { Schema, safeDecodeUnknown } from '@shared/schema'
import { actionManagementRequestSchema } from '@shared/schemas/action-management'
import {
  type HostBackedGuiChannel,
  HOST_UI_REVISION_35_READ_ONLY_CHANNELS,
} from '@shared/types/host-ui-protocol'
import { HOST_UI_REVISION_39_READ_ONLY_CHANNELS } from '@shared/types/host-ui-revision-39'
import { HOST_UI_REVISION_40_PARALLEL_WAGGLE_READ_ONLY_CHANNELS } from '@shared/types/host-ui-revision-40'
import { HOST_UI_REVISION_41_READ_ONLY_CHANNELS } from '@shared/types/host-ui-revision-41'
import { HOST_UI_REVISION_42_READ_ONLY_CHANNELS } from '@shared/types/host-ui-revision-42'
import { HOST_UI_REVISION_44_READ_ONLY_CHANNELS } from '@shared/types/host-ui-revision-44'
import { HOST_UI_REVISION_47_READ_ONLY_CHANNELS } from '@shared/types/host-ui-machine-channels/git'

/** Channels that only read, whatever their arguments. */
export const READ_ONLY_HOST_UI_CHANNELS: ReadonlySet<HostBackedGuiChannel> =
  new Set<HostBackedGuiChannel>([
    'agent:list-active-runs',
    'agent:get-context-usage',
    'agent:list-extension-commands',
    'sessions:get-detail',
    'sessions:list-by-ids',
    'sessions:list-page',
    'sessions:list-projects',
    'sessions:list-hive-page',
    'sessions:list-hive-tree-page',
    'sessions:list-pending-reports',
    'linked-change-requests:list',
    'linked-change-requests:summaries',
    // A provider read through the change-request service's cache; it writes nothing.
    'change-request:read',
    'change-requests:list',
    'change-requests:figure',
    'sessions:note-change-state',
    'sessions:list-saved-notes',
    'first-run:detect-ollama',
    'sessions:list-archived-branches',
    'sessions:query-archived-items',
    'sessions:list-archived-item-refs',
    'sessions:get-tree',
    'sessions:get-workspace',
    'sessions:search-tree',
    'sessions:turn-checkpoints:list',
    'sessions:turn-diff:get',
    'sessions:turn-diff-files:get',
    'sessions:turn-diff-files:list',
    'sessions:pins:list',
    'sessions:resources:get',
    'sessions:resources:locate-image',
    'sessions:resources:node-page',
    'sessions:resources:list-by-node-ids',
    'sessions:resources:thumbnail',
    'settings:get',
    'extensions:list-packages',
    'extensions:list-contributions',
    'mcp:list-secrets',
    'mcp:get-configuration',
    // Not `mcp:inspect-server`: it connects to the server and may start its process, so it is
    // neither replayed after an ambiguous failure nor answered while the Host drains.
    'mcp:get-server-statuses',
    'mcp:preview-imports',
    'mcp:search-registry',
    'mcp:get-registry-server',
    'mcp:get-session-enabled',
    'mcp:list-app-catalog',
    'providers:get-models',
    // One GET to the provider's usage endpoint, bounded at 15 s; it writes nothing (#511).
    'providers:get-usage',
    'docs:discover',
    'skills:list',
    'skills:get-preview',
    'agent-definitions:list-display',
    'agent-definitions:get-preview',
    // Reads other tools' Agent folders and plans each file; it writes nothing.
    'agent-definitions:discover-imports',
    'git:change-request:panel',
    'git:change-request:merge-candidate',
    'git:session:verify-working-path',
    'worktrees:inventory',
    'worktrees:measure',
    'worktrees:automatic-removal-log',
    'desktop-notifications:list',
    'memory:list-notes',
    'memory:activity-counts',
    'memory:list-providers',
    'memory:provider-notes-count',
    // Read other tools' memory files and split one into drafts; they write nothing.
    'memory:import-sources',
    'memory:import-preview',
    // Each area of machine work lists its own (`host-ui-machine-channels/`).
    ...HOST_UI_REVISION_35_READ_ONLY_CHANNELS,
    // Parallel Waggle's Lineups, defaults and groups: one short file read or Host database read.
    ...HOST_UI_REVISION_39_READ_ONLY_CHANNELS,
    // The default Lineup the Waggle Mode page and Ask other models read: a short file read.
    ...HOST_UI_REVISION_40_PARALLEL_WAGGLE_READ_ONLY_CHANNELS,
    // The Pull requests page: a request read fresh before a write, and the Host's link records.
    ...HOST_UI_REVISION_41_READ_ONLY_CHANNELS,
    // Linked issues and Issues page reads.
    ...HOST_UI_REVISION_42_READ_ONLY_CHANNELS,
    ...HOST_UI_REVISION_44_READ_ONLY_CHANNELS,
    // Combined branch + working-tree diff reads.
    ...HOST_UI_REVISION_47_READ_ONLY_CHANNELS,
  ])

const replaySafeAgentDefinitionInvocationSchema = Schema.Struct({
  command: Schema.Struct({ operation: Schema.Literals(['list', 'import-plan', 'refresh-plan']) }),
})

function isReplaySafeAgentDefinitionInvocation(args: readonly unknown[]) {
  return args.length === 1 && Schema.is(replaySafeAgentDefinitionInvocationSchema)(args[0])
}

/**
 * Whether a Host UI invocation only reads. Such reads can be replayed after an ambiguous
 * transport failure, and a draining Host still answers them so the desktop app stays usable
 * while its work ends. Mutations, including mixed read/write channels, are never read-only.
 */
export function isReadOnlyHostUiInvocation(
  channel: HostBackedGuiChannel,
  args: readonly unknown[],
) {
  if (channel === 'project-actions:manage') {
    if (args.length !== 1) return false
    const decoded = safeDecodeUnknown(actionManagementRequestSchema, args[0])
    return (
      decoded.success &&
      ['catalog', 'discover', 'runs', 'output', 'preparation', 'retained-preparation'].includes(
        decoded.data.operation.type,
      )
    )
  }
  if (channel === 'agent-definitions:manage') return isReplaySafeAgentDefinitionInvocation(args)
  return READ_ONLY_HOST_UI_CHANNELS.has(channel)
}
