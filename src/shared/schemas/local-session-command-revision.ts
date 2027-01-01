import { hostRestartCommandRevision } from './local-host-command-revision'
import {
  HOST_BACKED_MCP_GUI_CHANNELS,
  HOST_UI_REVISION_7_NEW_CHANNELS,
  HOST_UI_REVISION_9_REQUIRED_CHANNELS,
  HOST_UI_REVISION_10_REQUIRED_CHANNELS,
  HOST_UI_REVISION_11_REQUIRED_CHANNELS,
  HOST_UI_REVISION_12_REQUIRED_CHANNELS,
  HOST_UI_REVISION_13_REQUIRED_CHANNELS,
  HOST_UI_REVISION_16_REQUIRED_CHANNELS,
  HOST_UI_REVISION_17_REQUIRED_CHANNELS,
  HOST_UI_REVISION_20_REQUIRED_CHANNELS,
  HOST_UI_REVISION_21_ARGUMENT_COUNTS,
  HOST_UI_REVISION_21_REQUIRED_CHANNELS,
  HOST_UI_REVISION_23_REQUIRED_CHANNELS,
  HOST_UI_REVISION_24_AGENT_CHANNELS,
  HOST_UI_REVISION_24_ARGUMENT_COUNTS,
  HOST_UI_REVISION_24_REQUIRED_CHANNELS,
  HOST_UI_REVISION_24_SESSION_CHANNELS,
  HOST_UI_REVISION_25_REQUIRED_CHANNELS,
  HOST_UI_REVISION_29_ARGUMENT_COUNTS,
  HOST_UI_REVISION_29_REQUIRED_CHANNELS,
  HOST_UI_REVISION_30_REQUIRED_CHANNELS,
  HOST_UI_REVISION_31_REQUIRED_CHANNELS,
  HOST_UI_REVISION_33_REQUIRED_CHANNELS,
  HOST_UI_REVISION_35_ARGUMENT_COUNTS,
  HOST_UI_REVISION_35_REQUIRED_CHANNELS,
  HOST_UI_REVISION_36_REQUIRED_CHANNELS,
  HOST_UI_REVISION_37_ARGUMENT_COUNTS,
  HOST_UI_REVISION_37_REQUIRED_CHANNELS,
  HOST_UI_REVISION_38_REQUIRED_CHANNELS,
  HOST_UI_REVISION_39_REQUIRED_CHANNELS,
  HOST_UI_REVISION_40_REQUIRED_CHANNELS,
  HOST_UI_REVISION_42_REQUIRED_CHANNELS,
  type HostBackedGuiChannel,
  type HostUiV1Request,
} from '@shared/types/host-ui-protocol'
import { HOST_UI_REVISION_44_REQUIRED_CHANNELS } from '@shared/types/host-ui-revision-44'
import { HOST_UI_REVISION_39_PARALLEL_WAGGLE_CHANNELS } from '@shared/types/host-ui-revision-39'
import {
  LOCAL_SESSION_ARCHIVED_ITEMS_REVISION,
  LOCAL_SESSION_AUTHORIZATION_GRANTS_REVISION,
  LOCAL_SESSION_CHATS_REVISION,
  LOCAL_SESSION_COMPACTION_REVISION,
  LOCAL_SESSION_DESKTOP_NOTIFICATIONS_REVISION,
  LOCAL_SESSION_DESKTOP_SERVICE_REVISION,
  LOCAL_SESSION_FOLLOW_UP_EDIT_REVISION,
  LOCAL_SESSION_HOST_CONTROL_REVISION,
  LOCAL_SESSION_GIT_REVIEW_REVISION,
  LOCAL_SESSION_ISSUES_REVISION,
  LOCAL_SESSION_EXTENSION_INSTALL_REVISION,
  LOCAL_SESSION_KEPT_WORKTREES_REVISION,
  LOCAL_SESSION_LEGACY_HOST_UI_REVISION,
  LOCAL_SESSION_MACHINE_WORK_REVISION,
  LOCAL_SESSION_MCP_AUTH_REVISION,
  LOCAL_SESSION_MCP_CONFIGURATION_REVISION,
  LOCAL_SESSION_MCP_HOST_UI_REVISION,
  LOCAL_SESSION_MEMORY_PROVIDERS_REVISION,
  LOCAL_SESSION_MEMORY_REVISION,
  LOCAL_SESSION_NATIVE_ACTIONS_REVISION,
  LOCAL_SESSION_PARALLEL_WAGGLE_OPERATIONS_REVISION,
  LOCAL_SESSION_PARALLEL_WAGGLE_REVISION,
  LOCAL_SESSION_PENDING_REPORTS_REVISION,
  LOCAL_SESSION_PROJECT_CATALOG_REVISION,
  LOCAL_SESSION_REPORT_WAKE_REVISION,
  LOCAL_SESSION_RESOURCE_HOST_UI_REVISION,
  LOCAL_SESSION_RUN_START_MODEL_REVISION,
  LOCAL_SESSION_SCHEDULED_TASKS_REVISION,
  LOCAL_SESSION_SESSION_DATA_REVISION,
  LOCAL_SESSION_SESSION_SETTINGS_REVISION,
  LOCAL_SESSION_SOURCE_CONTROL_REVISION,
  LOCAL_SESSION_STEERING_RECEIPT_REVISION,
  LOCAL_SESSION_TITLE_REGENERATION_REVISION,
  LOCAL_SESSION_TURN_DIFF_FILES_REVISION,
  LOCAL_SESSION_UPDATE_REVISION,
  LOCAL_SESSION_WAGGLE_REVISION,
  LOCAL_SESSION_WORKSPACE_AUTHORIZATION_REVISION,
  LOCAL_SESSION_WORKTREE_INVENTORY_REVISION,
  LOCAL_SESSION_WORKTREE_TOOLS_REVISION,
  type LocalSessionCommandPayload,
} from '@shared/types/local-session-protocol'
import {
  deletesSavedNotes,
  pullRequestsPageRevision,
  repositoryCloneRevision,
  usageLimitResumeRevision,
} from './local-session-argument-revisions'

/** Whether `channels` lists `channel`; an area that lists none yet holds no channel. */
function includesChannel(channels: readonly string[], channel: string) {
  return channels.includes(channel)
}

/** Whether the request passes an argument its channel gained in the revision with `counts`. */
function usesArgumentAddedIn(
  counts: Partial<Record<HostBackedGuiChannel, number>>,
  request: Pick<HostUiV1Request, 'channel' | 'args'>,
) {
  const count = counts[request.channel]
  return count !== undefined && request.args.length >= count
}

/**
 * MCP configuration, Pi session discovery's project removal, and the slash menu's Pi extension
 * commands ship with revision 24.
 */
function requiresRevision24(request: Pick<HostUiV1Request, 'channel' | 'args'>) {
  const { channel } = request
  return (
    HOST_UI_REVISION_24_REQUIRED_CHANNELS.some((candidate) => candidate === channel) ||
    HOST_UI_REVISION_24_SESSION_CHANNELS.some((candidate) => candidate === channel) ||
    HOST_UI_REVISION_24_AGENT_CHANNELS.some((candidate) => candidate === channel) ||
    usesArgumentAddedIn(HOST_UI_REVISION_24_ARGUMENT_COUNTS, request)
  )
}

/**
 * The Pull requests page ships with revision 41, Memory providers running together with 40,
 * extension installs, report wake and Parallel Waggle with 39, naming the worktrees a Session
 * deletion kept with 38, Memory and the first-run dialog with 37, pending reports with 36, machine
 * work with 35, Chats with 33, Desktop notifications with 31, Settings > Worktrees across projects
 * with 30, bounded Session reads with 29, the Archived items page with 25, MCP configuration and
 * more with 24.
 */
function newestRevisionRequirement(request: Pick<HostUiV1Request, 'channel' | 'args'>) {
  if (includesChannel(HOST_UI_REVISION_44_REQUIRED_CHANNELS, request.channel)) {
    return LOCAL_SESSION_GIT_REVIEW_REVISION
  }
  const repositoryClone = repositoryCloneRevision(request)
  if (repositoryClone !== null) return repositoryClone
  if (includesChannel(HOST_UI_REVISION_42_REQUIRED_CHANNELS, request.channel)) {
    return LOCAL_SESSION_ISSUES_REVISION
  }
  const pullRequestsPage = pullRequestsPageRevision(request)
  if (pullRequestsPage !== null) return pullRequestsPage
  if (includesChannel(HOST_UI_REVISION_40_REQUIRED_CHANNELS, request.channel)) {
    return LOCAL_SESSION_MEMORY_PROVIDERS_REVISION
  }
  if (includesChannel(HOST_UI_REVISION_39_PARALLEL_WAGGLE_CHANNELS, request.channel)) {
    return LOCAL_SESSION_PARALLEL_WAGGLE_REVISION
  }
  if (includesChannel(HOST_UI_REVISION_39_REQUIRED_CHANNELS, request.channel)) {
    return LOCAL_SESSION_EXTENSION_INSTALL_REVISION
  }
  return revisionRequirementBefore39(request)
}

function revisionRequirementBefore39(request: Pick<HostUiV1Request, 'channel' | 'args'>) {
  if (includesChannel(HOST_UI_REVISION_38_REQUIRED_CHANNELS, request.channel)) {
    return LOCAL_SESSION_KEPT_WORKTREES_REVISION
  }
  if (
    includesChannel(HOST_UI_REVISION_37_REQUIRED_CHANNELS, request.channel) ||
    usesArgumentAddedIn(HOST_UI_REVISION_37_ARGUMENT_COUNTS, request) ||
    deletesSavedNotes(request)
  ) {
    return LOCAL_SESSION_MEMORY_REVISION
  }
  if (includesChannel(HOST_UI_REVISION_36_REQUIRED_CHANNELS, request.channel)) {
    return LOCAL_SESSION_PENDING_REPORTS_REVISION
  }
  if (
    includesChannel(HOST_UI_REVISION_35_REQUIRED_CHANNELS, request.channel) ||
    usesArgumentAddedIn(HOST_UI_REVISION_35_ARGUMENT_COUNTS, request)
  ) {
    return LOCAL_SESSION_MACHINE_WORK_REVISION
  }
  if (HOST_UI_REVISION_33_REQUIRED_CHANNELS.some((candidate) => candidate === request.channel)) {
    return LOCAL_SESSION_CHATS_REVISION
  }
  if (HOST_UI_REVISION_31_REQUIRED_CHANNELS.some((candidate) => candidate === request.channel)) {
    return LOCAL_SESSION_DESKTOP_NOTIFICATIONS_REVISION
  }
  if (HOST_UI_REVISION_30_REQUIRED_CHANNELS.some((candidate) => candidate === request.channel)) {
    return LOCAL_SESSION_WORKTREE_INVENTORY_REVISION
  }
  if (
    HOST_UI_REVISION_29_REQUIRED_CHANNELS.some((candidate) => candidate === request.channel) ||
    usesArgumentAddedIn(HOST_UI_REVISION_29_ARGUMENT_COUNTS, request)
  ) {
    return LOCAL_SESSION_SESSION_DATA_REVISION
  }
  if (HOST_UI_REVISION_25_REQUIRED_CHANNELS.some((candidate) => candidate === request.channel)) {
    return LOCAL_SESSION_ARCHIVED_ITEMS_REVISION
  }
  return requiresRevision24(request) ? LOCAL_SESSION_MCP_CONFIGURATION_REVISION : null
}

const LEGACY_CHANNEL_REVISIONS: readonly (readonly [readonly string[], number])[] = [
  [HOST_UI_REVISION_23_REQUIRED_CHANNELS, LOCAL_SESSION_SOURCE_CONTROL_REVISION],
  [HOST_UI_REVISION_21_REQUIRED_CHANNELS, LOCAL_SESSION_SESSION_SETTINGS_REVISION],
  [HOST_UI_REVISION_20_REQUIRED_CHANNELS, LOCAL_SESSION_TITLE_REGENERATION_REVISION],
  [HOST_UI_REVISION_17_REQUIRED_CHANNELS, LOCAL_SESSION_NATIVE_ACTIONS_REVISION],
  [HOST_UI_REVISION_16_REQUIRED_CHANNELS, LOCAL_SESSION_RESOURCE_HOST_UI_REVISION],
  [HOST_UI_REVISION_13_REQUIRED_CHANNELS, LOCAL_SESSION_TURN_DIFF_FILES_REVISION],
  [HOST_UI_REVISION_12_REQUIRED_CHANNELS, LOCAL_SESSION_PROJECT_CATALOG_REVISION],
  [HOST_UI_REVISION_11_REQUIRED_CHANNELS, LOCAL_SESSION_DESKTOP_SERVICE_REVISION],
  [HOST_UI_REVISION_10_REQUIRED_CHANNELS, LOCAL_SESSION_AUTHORIZATION_GRANTS_REVISION],
  [HOST_UI_REVISION_9_REQUIRED_CHANNELS, LOCAL_SESSION_WORKSPACE_AUTHORIZATION_REVISION],
  [HOST_UI_REVISION_7_NEW_CHANNELS, LOCAL_SESSION_MCP_AUTH_REVISION],
  [HOST_BACKED_MCP_GUI_CHANNELS, LOCAL_SESSION_MCP_HOST_UI_REVISION],
]

/** The revision a Host UI request needs: its channel's, or later for an argument added since. */
export function requiredHostUiRevision(request: Pick<HostUiV1Request, 'channel' | 'args'>) {
  const { channel } = request
  const newest = newestRevisionRequirement(request)
  if (newest !== null) return newest
  if (usesArgumentAddedIn(HOST_UI_REVISION_21_ARGUMENT_COUNTS, request)) {
    return LOCAL_SESSION_SESSION_SETTINGS_REVISION
  }
  const matched = LEGACY_CHANNEL_REVISIONS.find(([channels]) => channels.includes(channel))
  return matched?.[1] ?? LOCAL_SESSION_LEGACY_HOST_UI_REVISION
}

/** Follow-up edit commands (ADR 0044) need a Host that can hold a Follow-up. */
export function isFollowUpEditCommand(payload: LocalSessionCommandPayload) {
  if (payload.contract === 'local-ui-v1') {
    return payload.request.command.operation === 'renew-follow-up-edit-hold'
  }
  if (payload.contract !== 'session-control-v2') return false
  const { operation } = payload.request.command
  return (
    operation === 'queue-edit-begin' ||
    operation === 'queue-edit-save' ||
    operation === 'queue-edit-cancel'
  )
}

const CONTRACT_REVISIONS: Partial<Record<LocalSessionCommandPayload['contract'], number>> = {
  'local-update-v1': LOCAL_SESSION_UPDATE_REVISION,
  'local-host-v1': LOCAL_SESSION_HOST_CONTROL_REVISION,
  'desktop-service-v1': LOCAL_SESSION_DESKTOP_SERVICE_REVISION,
  'local-compaction-v1': LOCAL_SESSION_COMPACTION_REVISION,
  'local-compaction-cancel-v1': LOCAL_SESSION_COMPACTION_REVISION,
  'session-waggle-v1': LOCAL_SESSION_WAGGLE_REVISION,
  'session-waggle-cancel-v1': LOCAL_SESSION_WAGGLE_REVISION,
  'scheduled-tasks-v1': LOCAL_SESSION_SCHEDULED_TASKS_REVISION,
  'parallel-waggle-v1': LOCAL_SESSION_PARALLEL_WAGGLE_OPERATIONS_REVISION,
}

/** A `message` or `start` that sets the Session's model needs a Host that can switch it. */
export function isRunStartModelCommand(payload: LocalSessionCommandPayload) {
  if (payload.contract !== 'session-control-v2') return false
  const { command } = payload.request
  return (
    (command.operation === 'message' || command.operation === 'start') &&
    command.input.modelId !== undefined
  )
}

function requiredSessionControlRevision(payload: LocalSessionCommandPayload) {
  if (isFollowUpEditCommand(payload)) return LOCAL_SESSION_FOLLOW_UP_EDIT_REVISION
  if (isRunStartModelCommand(payload)) return LOCAL_SESSION_RUN_START_MODEL_REVISION
  if (payload.contract !== 'session-control-v2') return undefined
  const { command } = payload.request
  if (command.operation === 'worktree-remove' || command.operation === 'worktree-recreate') {
    return LOCAL_SESSION_WORKTREE_TOOLS_REVISION
  }
  if (command.operation === 'report' && command.input.wake !== undefined) {
    return LOCAL_SESSION_REPORT_WAKE_REVISION
  }
  if (command.operation === 'queue-adopt') return LOCAL_SESSION_SESSION_SETTINGS_REVISION
  if (command.operation === 'steer' || command.operation === 'promote') {
    return LOCAL_SESSION_STEERING_RECEIPT_REVISION
  }
  return undefined
}

/** Moving a Chat to a project ships with Chats (ADR 0076). */
function isChatMoveCommand(payload: LocalSessionCommandPayload) {
  return (
    payload.contract === 'local-ui-v1' && payload.request.command.operation === 'move-to-project'
  )
}

/** A `search` for Chats alone (`chats: true`) ships with Memory (#622 decision 1). */
export function isChatsSearchQuery(payload: LocalSessionCommandPayload) {
  return (
    payload.contract === 'session-query-v2' &&
    payload.request.query.operation === 'search' &&
    payload.request.query.chats === true
  )
}

/** `worktrees-list` ships with the Hive's worktree actions. */
export function isWorktreesListQuery(payload: LocalSessionCommandPayload) {
  return (
    payload.contract === 'session-query-v2' && payload.request.query.operation === 'worktrees-list'
  )
}

export function requiredLocalSessionCommandRevision(payload: LocalSessionCommandPayload) {
  if (payload.contract === 'host-ui-v1') {
    const repositoryClone = repositoryCloneRevision(payload.request)
    if (repositoryClone !== null) return repositoryClone
  }
  const usageLimitResume = usageLimitResumeRevision(payload)
  if (usageLimitResume !== undefined) return usageLimitResume
  if (isWorktreesListQuery(payload)) return LOCAL_SESSION_WORKTREE_TOOLS_REVISION
  if (isChatsSearchQuery(payload)) return LOCAL_SESSION_MEMORY_REVISION
  if (isChatMoveCommand(payload)) return LOCAL_SESSION_CHATS_REVISION
  const sessionControlRevision = requiredSessionControlRevision(payload)
  if (sessionControlRevision !== undefined) return sessionControlRevision
  if (payload.contract === 'host-ui-v1') return requiredHostUiRevision(payload.request)
  return hostRestartCommandRevision(payload) ?? CONTRACT_REVISIONS[payload.contract]
}
