import { safeDecodeUnknown } from '@shared/schema'
import { actionManagementRequestSchema } from '@shared/schemas/action-management'
import { hostUiV1RequestSchema } from '@shared/schemas/host-ui-protocol'
import { HOST_UI_REVISION_35_SETTLING_CHANNELS } from '@shared/types/host-ui-machine-channels/revision-35'
import { HOST_UI_REVISION_39_SETTLING_CHANNELS } from '@shared/types/host-ui-revision-39'
import { HOST_UI_REVISION_40_PARALLEL_WAGGLE_SETTLING_CHANNELS } from '@shared/types/host-ui-revision-40'
import { isReadOnlyHostUiInvocation } from '../application/host-ui-read-only-invocation'

/**
 * Commands a draining Session Host still accepts. A drain waits for active work to end, so
 * it must keep accepting the commands that end or unblock that work: reading state,
 * interrupting or cancelling a Run, answering its questions, and stopping an Action or a
 * Workspace setup. Refusing them would leave a Run waiting on an approval nobody can give,
 * and the Host would never exit. Waits, including searches that wait for fresh results,
 * can last many minutes, so they stay refused.
 */
const SETTLING_CONTRACTS: ReadonlySet<string> = new Set([
  'local-host-v1',
  'local-compaction-cancel-v1',
  'session-waggle-cancel-v1',
])
const WAITING_QUERY_OPERATIONS: ReadonlySet<string> = new Set(['wait', 'exports-wait'])
/**
 * Reads that still do work on the Host: context usage builds a Pi session, the model catalog and
 * Agent definition plans load Pi resources, running extensions and installing missing packages,
 * and listing an MCP App server's catalog connects to it (and may start it). Inspecting an MCP
 * server does too, and it is not replay-safe either. Only listing Agent definitions stays admitted.
 */
const WORKING_HOST_UI_READS: ReadonlySet<string> = new Set([
  'agent:get-context-usage',
  'agent:list-extension-commands',
  'providers:get-models',
  // Loads Pi's model catalog (and a project's resources) to plan each file it finds.
  'agent-definitions:discover-imports',
  'mcp:inspect-server',
  'mcp:list-app-catalog',
  // Walks a whole worktree folder, which can take minutes.
  'worktrees:measure',
  // Runs `git status` in every worktree of every project.
  'worktrees:inventory',
  // Scan the Pi session files of the chosen range, which can take minutes on a long history.
  'usage-cost:get-view',
  'usage-cost:get-layout',
  'usage-cost:get-sessions',
  // The first step of a Git mutation whose confirmed step a drain refuses (ADR 0079).
  'git:working-tree:revert-all-candidate',
  'git:stacked-action:plan',
])

function loadsPiResources(channel: string, args: readonly unknown[]) {
  if (WORKING_HOST_UI_READS.has(channel)) return true
  if (channel !== 'agent-definitions:manage') return false
  return field(field(args[0], 'command'), 'operation') !== 'list'
}
const SETTLING_CONTROL_OPERATIONS: ReadonlySet<string> = new Set([
  'interrupt',
  'interrupt-descendants',
  'request-respond',
  'approval-respond',
  'queue-pause',
  // Releasing a Follow-up edit hold ends work; during a drain it does not start the next Run.
  'queue-edit-cancel',
  'export-cancel',
])
const SETTLING_ACTION_OPERATIONS: ReadonlySet<string> = new Set(['stop', 'stop-setup', 'output'])
/** Host UI channels that change state but start no work, as each area of machine work lists. */
const SETTLING_HOST_UI_CHANNELS: ReadonlySet<string> = new Set([
  ...HOST_UI_REVISION_35_SETTLING_CHANNELS,
  // Saving or deleting a Lineup and setting Parallel Waggle's defaults are one file write each.
  ...HOST_UI_REVISION_39_SETTLING_CHANNELS,
  // Choosing the default Lineup is one file write, too.
  ...HOST_UI_REVISION_40_PARALLEL_WAGGLE_SETTLING_CHANNELS,
  // Stops Runs for an update the person chose to install now: it ends the work a drain waits for.
  'agent:interrupt-runs-for-update',
])

function field(value: unknown, key: string) {
  const result: unknown =
    typeof value === 'object' && value !== null ? Reflect.get(value, key) : undefined
  return result
}

function admitsQuery(request: unknown) {
  const query = field(request, 'query')
  const operation = field(query, 'operation')
  if (typeof operation !== 'string' || WAITING_QUERY_OPERATIONS.has(operation)) return false
  const waitsForFreshResults =
    operation === 'search' &&
    field(query, 'mode') !== 'lexical' &&
    field(query, 'requireFresh') === true &&
    Number(field(query, 'waitTimeoutMs') ?? 0) > 0
  return !waitsForFreshResults
}

function settlesActionWork(channel: string, args: readonly unknown[]) {
  if (channel !== 'project-actions:manage' || args.length !== 1) return false
  const decoded = safeDecodeUnknown(actionManagementRequestSchema, args[0])
  return decoded.success && SETTLING_ACTION_OPERATIONS.has(decoded.data.operation.type)
}

/**
 * The desktop app reads everything through Host UI requests, so its reads are admitted too:
 * a user who opens the app to answer an approval must be able to load the Session.
 */
function admitsHostUiRequest(request: unknown) {
  const decoded = safeDecodeUnknown(hostUiV1RequestSchema, request)
  if (!decoded.success) return false
  const { channel } = decoded.data
  // Arguments travel as `{ kind: 'value', value }` or `{ kind: 'undefined' }`.
  const args = decoded.data.args.map((argument) =>
    argument.kind === 'value' ? argument.value : undefined,
  )
  if (SETTLING_HOST_UI_CHANNELS.has(channel) || settlesActionWork(channel, args)) return true
  return !loadsPiResources(channel, args) && isReadOnlyHostUiInvocation(channel, args)
}

export function isAdmittedWhileDraining(payload: unknown) {
  const contract = field(payload, 'contract')
  const request = field(payload, 'request')
  if (typeof contract !== 'string') return false
  if (SETTLING_CONTRACTS.has(contract)) return true
  if (contract === 'session-control-v2') {
    const operation = field(field(request, 'command'), 'operation')
    return typeof operation === 'string' && SETTLING_CONTROL_OPERATIONS.has(operation)
  }
  if (contract === 'session-query-v2') return admitsQuery(request)
  // Renewing a Follow-up edit hold changes only its lease; refusing it would expire an open edit.
  if (contract === 'local-ui-v1') {
    return field(field(request, 'command'), 'operation') === 'renew-follow-up-edit-hold'
  }
  if (contract === 'host-ui-v1') return admitsHostUiRequest(request)
  return false
}
