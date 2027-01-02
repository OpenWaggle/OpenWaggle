import { invoke, scopedInvoke } from './electron-transport'

const linkedIssues = scopedInvoke('linked-issues:')
const issues = scopedInvoke('issues:')

/** Linked issues and Issues page channels, read and changed in the Session Host. */
export const linkedIssuesApi = {
  listLinkedIssues: linkedIssues('list'),
  listLinkedIssueSummaries: linkedIssues('summaries'),
  linkIssue: linkedIssues('link'),
  unlinkIssue: linkedIssues('unlink'),
  readIssue: invoke('issue:read'),
  listHostIssues: issues('list'),
  writeIssue: issues('write'),
  createIssue: issues('create'),
  readIssueTemplates: issues('templates'),
  readIssueLinkedSessions: issues('linked-sessions'),
  workOnIssue: issues('work-on'),
}
