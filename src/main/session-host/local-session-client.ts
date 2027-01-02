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
import { usageLimitResumeSettingRevision } from '@shared/schemas/local-session-argument-revisions'
import { HOST_UI_REVISION_37_FIRST_RUN_CHANNELS } from '@shared/types/host-ui-protocol'
import { LOCAL_SESSION_ISSUE_WORK_ON_REVISION } from '@shared/types/host-ui-revision-48'
import {
  LOCAL_SESSION_BACKGROUND_CLONE_REVISION,
  LOCAL_SESSION_EXTENSION_INSTALL_REVISION,
  LOCAL_SESSION_GIT_REVIEW_REVISION,
  LOCAL_SESSION_ISSUES_REVISION,
  LOCAL_SESSION_KEPT_WORKTREES_REVISION,
  LOCAL_SESSION_MEMORY_PROVIDERS_REVISION,
  LOCAL_SESSION_MEMORY_REVISION,
  LOCAL_SESSION_PROJECT_FAVORITES_REVISION,
  LOCAL_SESSION_PULL_REQUESTS_PAGE_REVISION,
  LOCAL_SESSION_REPOSITORY_CLONE_REVISION,
  LOCAL_SESSION_REPOSITORY_PUBLISH_REVISION,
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
function extensionInstallRevisionFeature(channel: string) {
  if (channel === 'sessions:wake-for-pending-reports') {
    return 'waking a Session for pending reports'
  }
  if (channel.startsWith('parallel-waggle:')) {
    return 'Parallel Waggle'
  }
  return 'installing extensions'
}

/** What revision 40 carries beside Memory providers: Usage layouts, linked change requests, tokens. */
function memoryProvidersRevisionFeature(channel: string) {
  if (channel === 'usage-cost:get-layout') {
    return 'Usage layouts'
  }
  if (channel.startsWith('linked-change-requests:')) {
    return 'linked change requests'
  }
  if (channel.startsWith('change-request-watch:')) {
    return 'watching change requests'
  }
  if (channel.startsWith('change-request:')) {
    return "reading a change request's checks and conversation"
  }
  if (
    channel === 'source-control:save-host-token' ||
    channel === 'source-control:remove-host-token'
  ) {
    return 'saving source control tokens'
  }
  return 'several Memory providers'
}

/** What the newest revisions, each with one feature, name for a Host that lacks them. */
const REVISION_FEATURES = new Map<number, string>([
  [LOCAL_SESSION_ISSUE_WORK_ON_REVISION, 'starting a Session on an issue'],
  [LOCAL_SESSION_GIT_REVIEW_REVISION, 'reviewing changes in the diff panel'],
  [LOCAL_SESSION_REPOSITORY_PUBLISH_REVISION, 'publishing a local repository'],
  [
    LOCAL_SESSION_BACKGROUND_CLONE_REVISION,
    'cloning a repository in the background from a host picker or URL',
  ],
  [LOCAL_SESSION_PROJECT_FAVORITES_REVISION, 'favorite projects and ordering projects by use'],
  [LOCAL_SESSION_REPOSITORY_CLONE_REVISION, 'cloning a repository from OpenWaggle'],
  [LOCAL_SESSION_ISSUES_REVISION, 'issues and linked issues'],
  [LOCAL_SESSION_PULL_REQUESTS_PAGE_REVISION, 'the Pull requests page'],
])

function unsupportedHostUiFeature(request: HostUiPayload['request']) {
  if (usageLimitResumeSettingRevision(request) !== undefined) {
    return 'resuming Runs when a usage limit resets'
  }
  const revision = requiredHostUiRevision(request)
  const feature = revision === undefined ? undefined : REVISION_FEATURES.get(revision)
  if (feature !== undefined) {
    return feature
  }
  if (revision === LOCAL_SESSION_MEMORY_PROVIDERS_REVISION) {
    return memoryProvidersRevisionFeature(request.channel)
  }
  if (revision === LOCAL_SESSION_EXTENSION_INSTALL_REVISION) {
    return extensionInstallRevisionFeature(request.channel)
  }
  if (revision === LOCAL_SESSION_KEPT_WORKTREES_REVISION) {
    // Revision 38 also carries the Summary's Usage section and Restart now's stop.
    if (request.channel === 'providers:get-usage') {
      return 'reading provider usage'
    }
    if (request.channel === 'agent:interrupt-runs-for-update') {
      return 'stopping Runs for an update'
    }
    return 'naming the worktrees a deleted Session kept'
  }
  if (revision === LOCAL_SESSION_MEMORY_REVISION) {
    // Revision 37 also carries the first-run dialog's requests.
    return isFirstRunRequest(request.channel) ? "the welcome dialog's requests" : 'Memory'
  }
  if (request.channel.startsWith('mcp:')) {
    return 'managing MCP servers'
  }
  return request.channel === 'sessions:create'
    ? 'creating a Session at a thinking level'
    : 'Host UI requests'
}

function unsupportedWorktreeFeature(payload: LocalSessionCommandPayload) {
  if (isWorktreesListQuery(payload)) {
    return 'listing worktrees'
  }
  if (payload.contract !== 'session-control-v2') return undefined
  const { operation } = payload.request.command
  return operation === 'worktree-remove' || operation === 'worktree-recreate'
    ? 'removing or recreating worktrees'
    : undefined
}

function unsupportedHostFeature(payload: LocalSessionCommandPayload) {
  return isHostRestartCommand(payload)
    ? 'reporting its status or being restarted'
    : 'being stopped from the CLI'
}

/** What the command needs that an older Host lacks, as the words that end the refusal. */
function unsupportedFeature(payload: LocalSessionCommandPayload) {
  if (isFollowUpEditCommand(payload)) {
    return 'editing queued messages'
  }
  if (payload.contract === 'local-update-v1') {
    return 'update channel commands'
  }
  if (payload.contract === 'local-host-v1') {
    return unsupportedHostFeature(payload)
  }
  if (payload.contract === 'desktop-service-v1') {
    return 'desktop services'
  }
  if (isRunStartModelCommand(payload)) {
    return "changing a Session's model from a message or start"
  }
  const worktree = unsupportedWorktreeFeature(payload)
  if (worktree) return worktree
  if (payload.contract === 'session-control-v2') {
    const { operation } = payload.request.command
    if (operation === 'report') {
      return 'report wake'
    }
    if (operation === 'request-respond') {
      return 'trying a usage-limit pause again'
    }
    return operation === 'queue-adopt'
      ? 'sending a queued message as yourself'
      : 'steering delivery receipts'
  }
  if (isChatsSearchQuery(payload)) {
    return 'searching Chats alone'
  }
  if (payload.contract === 'host-ui-v1') return unsupportedHostUiFeature(payload.request)
  return payload.contract === 'local-compaction-v1' ||
    payload.contract === 'local-compaction-cancel-v1'
    ? 'manual compaction'
    : 'explicit Waggle commands'
}

function unsupportedRevisionMessage(payload: LocalSessionCommandPayload) {
  return `The connected Session Host does not support ${unsupportedFeature(payload)}.`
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
      throw new LocalSessionHostUnavailableError(unsupportedRevisionMessage(input.payload), {
        incompatible: true,
      })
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
