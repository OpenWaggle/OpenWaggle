import type { IpcInvokeChannel } from './ipc'

/**
 * Revision 42 adds linked issues and the Issues page channels (issue #702 PR 6a/6b).
 * Revision 41 shipped in v1.0.0-beta.59 without them, and an older Host decodes Host UI channel
 * names and event kinds strictly.
 */
export const HOST_UI_REVISION_42_LINKED_ISSUE_CHANNELS = [
  'linked-issues:list',
  'linked-issues:summaries',
  'linked-issues:link',
  'linked-issues:unlink',
] as const satisfies readonly IpcInvokeChannel[]

export const HOST_UI_REVISION_42_ISSUE_PAGE_CHANNELS = [
  'issue:read',
  'issues:list',
  'issues:write',
  'issues:create',
  'issues:templates',
  'issues:linked-sessions',
] as const satisfies readonly IpcInvokeChannel[]

export const HOST_UI_REVISION_42_READ_ONLY_CHANNELS = [
  'linked-issues:list',
  'linked-issues:summaries',
  'issue:read',
  'issues:list',
  'issues:templates',
  'issues:linked-sessions',
] as const satisfies readonly IpcInvokeChannel[]

export type HostUiLinkedIssueChannel =
  | (typeof HOST_UI_REVISION_42_LINKED_ISSUE_CHANNELS)[number]
  | (typeof HOST_UI_REVISION_42_ISSUE_PAGE_CHANNELS)[number]

export const HOST_UI_REVISION_42_REQUIRED_CHANNELS = [
  ...HOST_UI_REVISION_42_LINKED_ISSUE_CHANNELS,
  ...HOST_UI_REVISION_42_ISSUE_PAGE_CHANNELS,
] as const satisfies readonly IpcInvokeChannel[]
