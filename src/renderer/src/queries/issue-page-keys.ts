import type { IssueListQuery, IssueRepositoryReadTarget } from '@shared/types/issue-page'

/**
 * Query keys for the Issues page (issue #702). Imported only by the lazy Issues feature chunk so
 * none of these keys join the startup graph.
 */
export const issuePageKeys = {
  lists: ['issueList'] as const,
  list: (query: IssueListQuery) => ['issueList', query] as const,
  hostPage: (query: IssueListQuery, host: string, tracker: string, cursor: string) =>
    ['issueList', query, host, tracker, cursor] as const,
  readsRoot: ['issueReads'] as const,
  issueRoot: (url: string) => ['issueReads', url] as const,
  section: (url: string, section: string, param: string | null = null) =>
    ['issueReads', url, section, param] as const,
  image: (url: string, source: string, subjectId: string | null) =>
    ['issueReads', url, 'image', subjectId, source] as const,
  templates: (target: IssueRepositoryReadTarget) =>
    ['issueTemplates', target.tracker, target.host, target.repository] as const,
  linkedSessionsRoot: ['issueLinkedSessions'] as const,
  linkedSessions: (keys: readonly string[]) =>
    ['issueLinkedSessions', [...new Set(keys)].sort()] as const,
  sessionLinkChoices: (projectPath: string, searchText: string) =>
    ['issueSessionLinkChoices', projectPath, searchText] as const,
}
