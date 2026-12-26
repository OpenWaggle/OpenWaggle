import { PARALLEL_WAGGLE_DEFAULT_WAIT_MS } from '@shared/constants/parallel-waggle'
import {
  isChatsSearchQuery,
  isFollowUpEditCommand,
  isRunStartModelCommand,
  isWorktreesListQuery,
  requiredHostUiRevision,
  requiredLocalSessionCommandRevision,
} from '@shared/schemas/local-session-command-revision'
import { isHostRestartCommand } from '@shared/schemas/local-host-command-revision'
import { decodeLocalSessionCommandPayload } from '@shared/schemas/local-session-protocol'
import { HOST_UI_REVISION_37_FIRST_RUN_CHANNELS } from '@shared/types/host-ui-protocol'
import {
  LOCAL_SESSION_EXTENSION_INSTALL_REVISION,
  LOCAL_SESSION_KEPT_WORKTREES_REVISION,
  LOCAL_SESSION_MEMORY_PROVIDERS_REVISION,
  LOCAL_SESSION_MEMORY_REVISION,
  LOCAL_SESSION_SUPPORTED_REVISIONS,
  type LocalSessionCommandPayload,
} from '@shared/types/local-session-protocol'
import {
  LOCAL_SESSION_DEFAULT_CLIENT_TIMEOUT_MS,
  type LocalSessionClientConnectionInput,
  type LocalSessionClientKind,
  openLocalSessionConnection,
  writeLocalSessionFrame,
} from './local-session-client-connection'
import { LocalSessionHostUnavailableError } from './local-session-client-protocol-error'
import { decodeLocalSessionCommandResponse } from './local-session-client-response'

export {
  type LocalSessionClientConnectionInput,
  LocalSessionHostUpgradePendingError,
} from './local-session-client-connection'
export { watchLocalSessionEvents } from './local-session-event-client'

const LONG_RUNNING_COMMAND_GRACE_MS = 5_000

type HostUiPayload = Extract<LocalSessionCommandPayload, { contract: 'host-ui-v1' }>

/** The first-run dialog's requests, which revision 37 carries beside Memory's. */
function isFirstRunRequest(channel: string) {
  return (
    channel === 'agent-definitions:discover-imports' ||
    HOST_UI_REVISION_37_FIRST_RUN_CHANNELS.some((firstRun) => firstRun === channel)
  )
}

/** What revision 39 carries beside extension install: report wake's channel and Parallel Waggle. */
function extensionInstallRevisionMessage(channel: string) {
  if (channel === 'sessions:wake-for-pending-reports') {
    return 'The connected Session Host does not support waking a Session for pending reports.'
  }
  if (channel.startsWith('parallel-waggle:')) {
    return 'The connected Session Host does not support Parallel Waggle.'
  }
  return 'The connected Session Host does not support installing extensions.'
}

/** What revision 40 carries beside Memory providers: Usage layouts, linked change requests, tokens. */
function memoryProvidersRevisionMessage(channel: string) {
  if (channel === 'usage-cost:get-layout') {
    return 'The connected Session Host does not support Usage layouts.'
  }
  if (channel.startsWith('linked-change-requests:')) {
    return 'The connected Session Host does not support linked change requests.'
  }
  if (channel.startsWith('change-request-watch:')) {
    return 'The connected Session Host does not support watching change requests.'
  }
  if (channel.startsWith('change-requests:')) {
    return 'The connected Session Host does not support the Pull requests page.'
  }
  if (channel.startsWith('change-request:')) {
    return "The connected Session Host does not support reading a change request's checks and conversation."
  }
  if (
    channel === 'source-control:save-host-token' ||
    channel === 'source-control:remove-host-token'
  ) {
    return 'The connected Session Host does not support saving source control tokens.'
  }
  return 'The connected Session Host does not support several Memory providers.'
}

function unsupportedHostUiMessage(request: HostUiPayload['request']) {
  const revision = requiredHostUiRevision(request)
  if (revision === LOCAL_SESSION_MEMORY_PROVIDERS_REVISION) {
    return memoryProvidersRevisionMessage(request.channel)
  }
  if (revision === LOCAL_SESSION_EXTENSION_INSTALL_REVISION) {
    return extensionInstallRevisionMessage(request.channel)
  }
  if (revision === LOCAL_SESSION_KEPT_WORKTREES_REVISION) {
    // Revision 38 also carries the Summary's Usage section and Restart now's stop.
    if (request.channel === 'providers:get-usage') {
      return 'The connected Session Host does not support reading provider usage.'
    }
    if (request.channel === 'agent:interrupt-runs-for-update') {
      return 'The connected Session Host does not support stopping Runs for an update.'
    }
    return 'The connected Session Host does not support naming the worktrees a deleted Session kept.'
  }
  if (revision === LOCAL_SESSION_MEMORY_REVISION) {
    // Revision 37 also carries the first-run dialog's requests.
    return isFirstRunRequest(request.channel)
      ? "The connected Session Host does not support the welcome dialog's requests."
      : 'The connected Session Host does not support Memory.'
  }
  if (request.channel.startsWith('mcp:')) {
    return 'The connected Session Host does not support managing MCP servers.'
  }
  return request.channel === 'sessions:create'
    ? 'The connected Session Host does not support creating a Session at a thinking level.'
    : 'The connected Session Host does not support Host UI requests.'
}

function unsupportedWorktreeMessage(payload: LocalSessionCommandPayload) {
  if (isWorktreesListQuery(payload)) {
    return 'The connected Session Host does not support listing worktrees.'
  }
  if (payload.contract !== 'session-control-v2') return undefined
  const { operation } = payload.request.command
  return operation === 'worktree-remove' || operation === 'worktree-recreate'
    ? 'The connected Session Host does not support removing or recreating worktrees.'
    : undefined
}

function unsupportedRevisionMessage(payload: LocalSessionCommandPayload) {
  if (isFollowUpEditCommand(payload)) {
    return 'The connected Session Host does not support editing queued messages.'
  }
  if (payload.contract === 'local-update-v1') {
    return 'The connected Session Host does not support update channel commands.'
  }
  if (isHostRestartCommand(payload)) {
    return 'The connected Session Host does not support reporting its status or being restarted.'
  }
  if (payload.contract === 'local-host-v1') {
    return 'The connected Session Host does not support being stopped from the CLI.'
  }
  if (payload.contract === 'desktop-service-v1') {
    return 'The connected Session Host does not support desktop services.'
  }
  if (isRunStartModelCommand(payload)) {
    return "The connected Session Host does not support changing a Session's model from a message or start."
  }
  const worktree = unsupportedWorktreeMessage(payload)
  if (worktree) return worktree
  if (payload.contract === 'session-control-v2') {
    const { operation } = payload.request.command
    if (operation === 'report') {
      return 'The connected Session Host does not support report wake.'
    }
    return operation === 'queue-adopt'
      ? 'The connected Session Host does not support sending a queued message as yourself.'
      : 'The connected Session Host does not support steering delivery receipts.'
  }
  if (isChatsSearchQuery(payload)) {
    return 'The connected Session Host does not support searching Chats alone.'
  }
  if (payload.contract === 'host-ui-v1') return unsupportedHostUiMessage(payload.request)
  return payload.contract === 'local-compaction-v1' ||
    payload.contract === 'local-compaction-cancel-v1'
    ? 'The connected Session Host does not support manual compaction.'
    : 'The connected Session Host does not support explicit Waggle commands.'
}

/**
 * The revisions this client offers for a command: those at or above the revision the Host requires
 * to decode it (`requiredLocalSessionCommandRevision`, the rule the Host itself applies).
 */
export function supportedRevisionsForCommand(payload: LocalSessionCommandPayload) {
  const minimum = requiredLocalSessionCommandRevision(payload)
  if (minimum === undefined) return undefined
  return LOCAL_SESSION_SUPPORTED_REVISIONS.filter((revision) => revision >= minimum)
}

function requestedWaitTimeoutMs(payload: LocalSessionCommandPayload) {
  if (payload.contract === 'parallel-waggle-v1') {
    const { command } = payload.request
    return command.operation === 'wait'
      ? (command.timeoutMs ?? PARALLEL_WAGGLE_DEFAULT_WAIT_MS)
      : undefined
  }
  if (payload.contract !== 'session-query-v2') return undefined
  const query = payload.request.query
  if (query.operation === 'wait' || query.operation === 'exports-wait') return query.timeoutMs
  return query.operation === 'search' ? query.waitTimeoutMs : undefined
}

export function resolveLocalSessionCommandTimeoutMs(
  payload: LocalSessionCommandPayload,
  explicitTimeoutMs?: number,
) {
  if (
    payload.contract === 'session-waggle-v1' ||
    payload.contract === 'local-compaction-v1' ||
    payload.contract === 'host-ui-v1' ||
    (payload.contract === 'session-control-v2' &&
      (payload.request.command.operation === 'steer' ||
        payload.request.command.operation === 'promote'))
  ) {
    return explicitTimeoutMs
  }
  const requestedWait = requestedWaitTimeoutMs(payload)
  const commandMinimum =
    requestedWait === undefined
      ? LOCAL_SESSION_DEFAULT_CLIENT_TIMEOUT_MS
      : requestedWait + LONG_RUNNING_COMMAND_GRACE_MS
  return Math.max(explicitTimeoutMs ?? LOCAL_SESSION_DEFAULT_CLIENT_TIMEOUT_MS, commandMinimum)
}

export async function executeLocalSessionCommand(input: {
  readonly paths: LocalSessionClientConnectionInput['paths']
  readonly payload: LocalSessionCommandPayload
  readonly clientKind?: LocalSessionClientKind
  readonly clientVersion: string
  readonly workingDirectory?: string
  readonly profile?: string
  readonly profileCredential?: string
  readonly timeoutMs?: number
  readonly supportedRevisions?: readonly number[]
  /**
   * Called as the command starts to go out to the Host, after the connection was answered. From
   * then on the Host may have received it; a failure before it means the Host never did.
   */
  readonly onCommandWrite?: () => void
}) {
  const responseTimeoutMs = resolveLocalSessionCommandTimeoutMs(input.payload, input.timeoutMs)
  const supportedRevisions = input.supportedRevisions ?? supportedRevisionsForCommand(input.payload)
  const { socket, reader, negotiation } = await openLocalSessionConnection({
    ...input,
    ...(supportedRevisions ? { supportedRevisions } : {}),
  })
  try {
    const minimumRevision = requiredLocalSessionCommandRevision(input.payload)
    if (minimumRevision !== undefined && negotiation.revision < minimumRevision) {
      throw new LocalSessionHostUnavailableError(unsupportedRevisionMessage(input.payload))
    }
    const requestId = globalThis.crypto.randomUUID()
    input.onCommandWrite?.()
    await writeLocalSessionFrame(socket, {
      kind: 'command',
      requestId,
      payload: decodeLocalSessionCommandPayload(input.payload),
    })
    return decodeLocalSessionCommandResponse(await reader.next(responseTimeoutMs), requestId)
  } finally {
    socket.destroy()
  }
}

export async function probeLocalSessionHost(input: LocalSessionClientConnectionInput) {
  const connection = await openLocalSessionConnection(input)
  connection.socket.destroy()
  return connection.negotiation
}
