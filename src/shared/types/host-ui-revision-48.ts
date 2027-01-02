import type { IpcInvokeChannel } from './ipc'

/** "Work on this" for an issue; the text below says what a revision-47 Host lacks. */
export const LOCAL_SESSION_ISSUE_WORK_ON_REVISION = 48 as const

/**
 * Revision 48 adds "Work on this" for an issue (issue #702, PR #834): `issues:work-on` starts a
 * Session in the project that holds the issue's repository and links the issue to it. A
 * revision-47 Host does not know the channel and decodes Host UI channel names strictly, so it
 * would refuse the request.
 */
export const HOST_UI_REVISION_48_ISSUE_WORK_ON_CHANNELS = [
  'issues:work-on',
] as const satisfies readonly IpcInvokeChannel[]

export type HostUiIssueWorkOnChannel = (typeof HOST_UI_REVISION_48_ISSUE_WORK_ON_CHANNELS)[number]

export const HOST_UI_REVISION_48_REQUIRED_CHANNELS = [
  ...HOST_UI_REVISION_48_ISSUE_WORK_ON_CHANNELS,
] as const satisfies readonly IpcInvokeChannel[]
