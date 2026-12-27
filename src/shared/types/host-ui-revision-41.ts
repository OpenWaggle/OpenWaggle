import type {
  HOST_UI_REVISION_40_CHANGE_REQUEST_READ_CHANNELS,
  HOST_UI_REVISION_40_CHANGE_REQUEST_WATCH_CHANNELS,
  HOST_UI_REVISION_40_LINKED_CHANGE_REQUEST_CHANNELS,
} from './host-ui-revision-40'
import type { IpcInvokeChannel } from './ipc'

/**
 * Revision 41 adds the Pull requests page (issue #702, ADR 0108); revision 40 shipped in beta.58
 * without it. These two are the page's sessionless reads: its list across hosts for a view and
 * filters, and the Sidebar's figure of requests waiting on the person's review. The Host also
 * publishes the sessionless, desktop-only `change-requests-changed` event naming a request whose
 * state the change-request service saw change. A revision-40 Host knows none of them.
 */
export const HOST_UI_REVISION_41_CHANGE_REQUEST_READ_CHANNELS = [
  'change-requests:list',
  'change-requests:figure',
] as const satisfies readonly IpcInvokeChannel[]

/**
 * What revision 41 adds to `change-request:read`, a revision-40 channel: a section of the Pull
 * requests page, named alone or with its parameter, and a third argument (`{ fresh }`). Revision
 * 40 read two sections, each by its name, and a revision-40 Host decodes the arguments exactly.
 */
export const HOST_UI_REVISION_40_CHANGE_REQUEST_READ_SECTIONS = ['checks', 'conversation'] as const

/** `change-request:read` with this many arguments passes the one revision 41 added. */
export const HOST_UI_REVISION_41_CHANGE_REQUEST_READ_ARGUMENT_COUNT = 3

/**
 * Revision 41 also carries the Pull requests page's writes, review drafts, "Work on this" and the
 * Sessions linked to its rows (ADR 0108). The desktop app's `change-requests:write` asks
 * `write-candidate`, confirms a merge, a close or a branch deletion with the person, then calls
 * `write-confirmed`. `review-draft` keeps a review's body and line comments in the Host until it
 * is submitted, `work-on` starts a Session on a request's branch, and `linked-sessions` names the
 * Sessions linking each listed request. A revision-40 Host knows none of them.
 */
export const HOST_UI_REVISION_41_CHANGE_REQUEST_PAGE_CHANNELS = [
  'change-requests:write-candidate',
  'change-requests:write-confirmed',
  'change-requests:review-draft',
  'change-requests:work-on',
  'change-requests:linked-sessions',
] as const satisfies readonly IpcInvokeChannel[]

/** A fresh read of the request a write names, and a read of the Host's link records. */
export const HOST_UI_REVISION_41_READ_ONLY_CHANNELS = [
  'change-requests:write-candidate',
  'change-requests:linked-sessions',
] as const satisfies readonly (typeof HOST_UI_REVISION_41_CHANGE_REQUEST_PAGE_CHANNELS)[number][]

export type HostUiChangeRequestPageChannel =
  (typeof HOST_UI_REVISION_41_CHANGE_REQUEST_PAGE_CHANNELS)[number]

/** The channels one dispatcher answers: a Session's links and watches, and the reads by URL. */
export type HostUiLinkedChangeRequestChannel =
  | (typeof HOST_UI_REVISION_40_LINKED_CHANGE_REQUEST_CHANNELS)[number]
  | (typeof HOST_UI_REVISION_40_CHANGE_REQUEST_WATCH_CHANNELS)[number]
  | (typeof HOST_UI_REVISION_40_CHANGE_REQUEST_READ_CHANNELS)[number]
  | (typeof HOST_UI_REVISION_41_CHANGE_REQUEST_READ_CHANNELS)[number]

export const HOST_UI_REVISION_41_REQUIRED_CHANNELS = [
  ...HOST_UI_REVISION_41_CHANGE_REQUEST_READ_CHANNELS,
  ...HOST_UI_REVISION_41_CHANGE_REQUEST_PAGE_CHANNELS,
] as const satisfies readonly IpcInvokeChannel[]
