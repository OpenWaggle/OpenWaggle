import type {
  ChangeRequestListQuery,
  ChangeRequestSectionRequest,
} from '@shared/types/change-request-page'

/**
 * The Pull requests page's query keys (issue #702). A request's sections sit under the same
 * `changeRequestReads` root as the inspector's checks and conversation, keyed by the request's
 * URL first, so a change event of either kind reads them all again. Only the page's lazy chunk
 * imports this file.
 */
export const changeRequestPageKeys = {
  /** Prefix of every list query. */
  lists: ['changeRequestList'] as const,
  /** The first page of every host for a view, state and filters. */
  list: (query: ChangeRequestListQuery) => ['changeRequestList', query] as const,
  /** The first page of one host for a view, state and filters (per-host progressive reads). */
  hostList: (query: ChangeRequestListQuery, host: string) =>
    ['changeRequestList', 'host', query, host] as const,
  /** One host's next page after `cursor`. */
  hostPage: (query: ChangeRequestListQuery, host: string, cursor: string) =>
    ['changeRequestList', query, host, cursor] as const,
  /** The Host's last-known snapshot for a view, read once without asking providers. */
  cachedList: (query: ChangeRequestListQuery) => ['changeRequestCachedList', query] as const,
  figure: ['changeRequestFigure'] as const,
  /** Prefix of every read of the Sessions linking a list's rows. */
  linkedSessionsRoot: ['changeRequestLinkedSessions'] as const,
  /** The Sessions linking these request keys, sorted so one set has one key. */
  linkedSessions: (keys: readonly string[]) =>
    ['changeRequestLinkedSessions', [...new Set(keys)].sort()] as const,
  /** The Sessions "Link to session…" found in a project for the typed text (story 21). */
  sessionLinkChoices: (projectPath: string, searchText: string) =>
    ['changeRequestSessionLinkChoices', projectPath, searchText] as const,
  /** A request's review draft as read against the head the window shows. */
  reviewDraft: (url: string, headCommit: string | null) =>
    ['changeRequestReviewDraft', url, headCommit] as const,
  reviewDrafts: ['changeRequestReviewDraft'] as const,
  /** Prefix of every section read of one request URL. */
  requestReads: (url: string) => ['changeRequestReads', url] as const,
  /** One section of one request, with what else names the read (a cursor, a path). */
  section: (url: string, section: string, request: ChangeRequestSectionRequest | null) =>
    ['changeRequestReads', url, section, request] as const,
}
