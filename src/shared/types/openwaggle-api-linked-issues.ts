import type { IpcInvokeMethod } from './ipc-api-methods'

/**
 * Linked issues and Issues page API exposed on `window.api` (issue #702, PR 6a/6b).
 */
export interface OpenWaggleLinkedIssuesApi {
  listLinkedIssues: IpcInvokeMethod<'linked-issues:list'>
  listLinkedIssueSummaries: IpcInvokeMethod<'linked-issues:summaries'>
  linkIssue: IpcInvokeMethod<'linked-issues:link'>
  unlinkIssue: IpcInvokeMethod<'linked-issues:unlink'>
  readIssue: IpcInvokeMethod<'issue:read'>
  listHostIssues: IpcInvokeMethod<'issues:list'>
  writeIssue: IpcInvokeMethod<'issues:write'>
  createIssue: IpcInvokeMethod<'issues:create'>
  readIssueTemplates: IpcInvokeMethod<'issues:templates'>
  readIssueLinkedSessions: IpcInvokeMethod<'issues:linked-sessions'>
  workOnIssue: IpcInvokeMethod<'issues:work-on'>
}
