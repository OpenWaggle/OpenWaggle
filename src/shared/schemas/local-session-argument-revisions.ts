import type { HostUiV1Request } from '@shared/types/host-ui-protocol'
import {
  HOST_UI_REVISION_40_CHANGE_REQUEST_READ_SECTIONS,
  HOST_UI_REVISION_41_CHANGE_REQUEST_READ_ARGUMENT_COUNT,
  HOST_UI_REVISION_41_REQUIRED_CHANNELS,
} from '@shared/types/host-ui-revision-41'
import { LOCAL_SESSION_PULL_REQUESTS_PAGE_REVISION } from '@shared/types/local-session-protocol'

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
