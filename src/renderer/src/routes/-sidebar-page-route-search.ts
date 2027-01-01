/** The longest request address the Pull requests page keeps in its link. */
const MAX_REQUEST_LENGTH = 4096
/** The longest tab name a page keeps; the page that reads it decides which names it knows. */
const MAX_TAB_LENGTH = 32

export interface SidebarPageRouteSearch {
  /**
   * The Pull requests page's selected request, by its web address, so a link and Back reopen it.
   * Explicit undefined: a TanStack Router search update clears the parameter with undefined.
   */
  readonly request?: string | undefined
  /**
   * The Issues page's selected issue, by its web address, so a link and Back reopen it.
   * Explicit undefined: a TanStack Router search update clears the parameter with undefined.
   */
  readonly issue?: string | undefined
  /**
   * The tab of Pull requests & Issues a link without an item opens: `pull-requests` or `issues`.
   * Explicit undefined, as `request` says.
   */
  readonly kind?: string | undefined
  /** The detail's tab, which it parses itself; explicit undefined, as `request` says. */
  readonly tab?: string | undefined
}

interface RawSidebarPageSearch {
  readonly request?: unknown
  readonly issue?: unknown
  readonly kind?: unknown
  readonly tab?: unknown
}

function boundedText(value: unknown, max: number) {
  if (typeof value !== 'string') return undefined
  const text = value.trim()
  return text === '' || text.length > max ? undefined : text
}

/** The router hands over every search key it parsed; only `request`, `issue`, `kind` and `tab` are kept. */
export function parseSidebarPageRouteSearch(rawSearch: object) {
  const search: RawSidebarPageSearch = rawSearch
  const parsed: SidebarPageRouteSearch = {
    request: boundedText(search.request, MAX_REQUEST_LENGTH),
    issue: boundedText(search.issue, MAX_REQUEST_LENGTH),
    kind: boundedText(search.kind, MAX_TAB_LENGTH),
    tab: boundedText(search.tab, MAX_TAB_LENGTH),
  }
  return parsed
}
