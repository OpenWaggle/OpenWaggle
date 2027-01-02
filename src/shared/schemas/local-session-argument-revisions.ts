import type { HostUiV1Request } from '@shared/types/host-ui-protocol'
import {
  HOST_UI_REVISION_40_CHANGE_REQUEST_READ_SECTIONS,
  HOST_UI_REVISION_41_CHANGE_REQUEST_READ_ARGUMENT_COUNT,
  HOST_UI_REVISION_41_REQUIRED_CHANNELS,
} from '@shared/types/host-ui-revision-41'
import { HOST_UI_REVISION_43_REQUIRED_CHANNELS } from '@shared/types/host-ui-revision-43'
import {
  HOST_UI_REVISION_44_REQUIRED_CHANNELS,
  HOST_UI_REVISION_44_SETTING_KEYS,
} from '@shared/types/host-ui-revision-44'
import { HOST_UI_REVISION_45_REPOSITORY_CLONE_ACTIONS } from '@shared/types/host-ui-revision-45'
import { HOST_UI_REVISION_47_REQUIRED_CHANNELS } from '@shared/types/host-ui-machine-channels/git'
import { HOST_UI_REVISION_46_REQUIRED_CHANNELS } from '@shared/types/host-ui-revision-46'
import {
  HOST_UI_REVISION_48_REQUIRED_CHANNELS,
  LOCAL_SESSION_ISSUE_WORK_ON_REVISION,
} from '@shared/types/host-ui-revision-48'
import {
  LOCAL_SESSION_BACKGROUND_CLONE_REVISION,
  LOCAL_SESSION_GIT_REVIEW_REVISION,
  LOCAL_SESSION_PROJECT_FAVORITES_REVISION,
  LOCAL_SESSION_PULL_REQUESTS_PAGE_REVISION,
  LOCAL_SESSION_REPOSITORY_CLONE_REVISION,
  LOCAL_SESSION_REPOSITORY_PUBLISH_REVISION,
  LOCAL_SESSION_USAGE_LIMIT_RESUME_REVISION,
  type LocalSessionCommandPayload,
} from '@shared/types/local-session-protocol'

/** A request whose arguments, not its channel alone, decide the revision it needs. */
type Request = Pick<HostUiV1Request, 'channel' | 'args'>

/**
 * `change-request:read` as the Pull requests page sends it (ADR 0108): the channel is older
 * (revision 40), which read `checks` and `conversation` by name with two arguments. A section of
 * the page, named alone or with its parameter, and the third argument came with revision 41, and
 * a revision-40 Host decodes the arguments exactly and would refuse them.
 */
function readsPullRequestsPageSection(request: Request) {
  if (request.channel !== 'change-request:read') return false
  if (request.args.length >= HOST_UI_REVISION_41_CHANGE_REQUEST_READ_ARGUMENT_COUNT) return true
  const section = request.args[1]
  // A request that names no section is refused by either Host, whatever the revision.
  if (section?.kind !== 'value') return false
  return !HOST_UI_REVISION_40_CHANGE_REQUEST_READ_SECTIONS.some((name) => name === section.value)
}

/** Revision 44 when the request is one Favorite projects and Project use brought, else null. */
export function projectFavoritesRevision(request: Request) {
  const channels: readonly string[] = HOST_UI_REVISION_44_REQUIRED_CHANNELS
  if (channels.includes(request.channel)) return LOCAL_SESSION_PROJECT_FAVORITES_REVISION
  if (request.channel !== 'settings:update') return null
  const patch = request.args[0]
  const value = patch?.kind === 'value' ? patch.value : null
  const writesKey =
    typeof value === 'object' &&
    value !== null &&
    HOST_UI_REVISION_44_SETTING_KEYS.some((key) => key in value)
  return writesKey ? LOCAL_SESSION_PROJECT_FAVORITES_REVISION : null
}

function extractValueObject(argument: Request['args'][number] | undefined) {
  if (argument?.kind !== 'value') return null
  return typeof argument.value === 'object' && argument.value !== null ? argument.value : null
}

function isRev45RepositoryCloneAction(request: Request) {
  const operation = extractValueObject(request.args[0])
  if (operation === null || !('action' in operation) || typeof operation.action !== 'string') {
    return false
  }
  const rev45Actions: readonly string[] = HOST_UI_REVISION_45_REPOSITORY_CLONE_ACTIONS
  return rev45Actions.includes(operation.action)
}

/** Revision 45 for background/picker/URL clone actions, else 43 for repository cloning (#702). */
export function repositoryCloneRevision(request: Request) {
  const channels: readonly string[] = HOST_UI_REVISION_43_REQUIRED_CHANNELS
  if (channels.includes(request.channel)) {
    return isRev45RepositoryCloneAction(request)
      ? LOCAL_SESSION_BACKGROUND_CLONE_REVISION
      : LOCAL_SESSION_REPOSITORY_CLONE_REVISION
  }
  if (request.channel !== 'settings:update') return null
  const patch = extractValueObject(request.args[0])
  return patch !== null && 'lastCloneParentDirectory' in patch
    ? LOCAL_SESSION_REPOSITORY_CLONE_REVISION
    : null
}

/** Revision 48 when the request is one "Work on this" for an issue brought, else null. */
function issueWorkOnRevision(request: Request) {
  const channels: readonly string[] = HOST_UI_REVISION_48_REQUIRED_CHANNELS
  return channels.includes(request.channel) ? LOCAL_SESSION_ISSUE_WORK_ON_REVISION : null
}

/** Revision 47 when the request is one the unified review diff brought, else null. */
function gitReviewRevision(request: Request) {
  const channels: readonly string[] = HOST_UI_REVISION_47_REQUIRED_CHANNELS
  return channels.includes(request.channel) ? LOCAL_SESSION_GIT_REVIEW_REVISION : null
}

/** Revision 46 when the request is one repository publishing brought (#702 story 68), else null. */
export function repositoryPublishRevision(request: Request) {
  const channels: readonly string[] = HOST_UI_REVISION_46_REQUIRED_CHANNELS
  return channels.includes(request.channel) ? LOCAL_SESSION_REPOSITORY_PUBLISH_REVISION : null
}

/** Revision 43 or later when a request needs one of them, newest first, else null. */
export function revisionFrom43(request: Request) {
  return (
    issueWorkOnRevision(request) ??
    gitReviewRevision(request) ??
    repositoryPublishRevision(request) ??
    projectFavoritesRevision(request) ??
    repositoryCloneRevision(request)
  )
}

/** Revision 41 when the request is one the Pull requests page brought, else null. */
export function pullRequestsPageRevision(request: Request) {
  const channels: readonly string[] = HOST_UI_REVISION_41_REQUIRED_CHANNELS
  return channels.includes(request.channel) || readsPullRequestsPageSection(request)
    ? LOCAL_SESSION_PULL_REQUESTS_PAGE_REVISION
    : null
}

/**
 * `sessions:delete` with `deleteSavedNotes` in its options (#622): the options argument is older
 * (revision 24), so its argument count cannot tell, and a revision-36 Host decodes the options
 * exactly and would refuse the field.
 */
export function deletesSavedNotes(request: Request) {
  if (request.channel !== 'sessions:delete') return false
  const options = request.args[1]
  return (
    options?.kind === 'value' &&
    typeof options.value === 'object' &&
    options.value !== null &&
    'deleteSavedNotes' in options.value
  )
}

/**
 * `settings:update` with `resumeAtUsageLimitReset`: the channel is older, and a revision-40 Host
 * decodes its patch exactly and would refuse the field.
 */
export function usageLimitResumeSettingRevision(request: Request) {
  if (request.channel !== 'settings:update') return undefined
  const patch = request.args[0]
  const writesSwitch =
    patch?.kind === 'value' &&
    typeof patch.value === 'object' &&
    patch.value !== null &&
    'resumeAtUsageLimitReset' in patch.value
  return writesSwitch ? LOCAL_SESSION_USAGE_LIMIT_RESUME_REVISION : undefined
}

/** Try again now on a usage-limit pause, a choice a revision-40 Host would refuse. */
function usageLimitTryAgainRevision(payload: LocalSessionCommandPayload) {
  if (payload.contract !== 'session-control-v2') return undefined
  const { command } = payload.request
  const triesAgain =
    command.operation === 'request-respond' &&
    command.response.kind === 'confirm' &&
    command.response.usageLimit?.choice === 'try-again'
  return triesAgain ? LOCAL_SESSION_USAGE_LIMIT_RESUME_REVISION : undefined
}

/** Revision 41 when the command carries Try again now or the resume switch (#735), else undefined. */
export function usageLimitResumeRevision(payload: LocalSessionCommandPayload) {
  return payload.contract === 'host-ui-v1'
    ? usageLimitResumeSettingRevision(payload.request)
    : usageLimitTryAgainRevision(payload)
}
