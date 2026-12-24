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
  /** One host's next page after `cursor`. */
  hostPage: (query: ChangeRequestListQuery, host: string, cursor: string) =>
    ['changeRequestList', query, host, cursor] as const,
  figure: ['changeRequestFigure'] as const,
  /** One section of one request, with what else names the read (a cursor, a path). */
  section: (url: string, section: string, request: ChangeRequestSectionRequest | null) =>
    ['changeRequestReads', url, section, request] as const,
}
