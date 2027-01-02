import { PAGE_KINDS, type PageKind, type PageSelection } from '../state/page-kind-store'

/**
 * The parts of the page's link that say which tab it shows and which item it opens. The router's
 * search carries an explicit undefined for each part a link leaves out.
 */
export interface PageAddress {
  readonly request?: string | undefined
  readonly issue?: string | undefined
  readonly kind?: string | undefined
}

export type PageKindSearch =
  | { readonly request: string }
  | { readonly issue: string }
  | { readonly kind: PageKind }

export function isPageKind(value: unknown): value is PageKind {
  return PAGE_KINDS.some((kind) => kind === value)
}

/**
 * The tab a link opens. A link to an item always opens its own tab: a pull request's on Pull
 * requests, an issue's on Issues. A link without an item names a tab (`kind`) or leaves it to the
 * tab the person used last.
 */
export function kindOfAddress(address: PageAddress, lastKind: PageKind) {
  if (address.request !== undefined) return 'pull-requests' satisfies PageKind
  if (address.issue !== undefined) return 'issues' satisfies PageKind
  return isPageKind(address.kind) ? address.kind : lastKind
}

/** The item a link opens, by its web address, or null for none. */
export function itemOfAddress(address: PageAddress) {
  return address.request ?? address.issue ?? null
}

/** The link for a tab with an item open on it, or the tab alone when none is. */
export function searchFor(kind: PageKind, selected: string | null) {
  const search: PageKindSearch =
    selected === null
      ? { kind }
      : kind === 'pull-requests'
        ? { request: selected }
        : { issue: selected }
  return search
}

/**
 * Where a page that just opened should go to show what it was left on: the item open on the tab
 * the link names, or null when the link opens an item already or that tab had none.
 */
export function restoredSearch(
  address: PageAddress,
  last: { readonly kind: PageKind; readonly selected: PageSelection },
) {
  if (itemOfAddress(address) !== null) return null
  const kind = kindOfAddress(address, last.kind)
  const selected = last.selected[kind]
  return selected === null ? null : searchFor(kind, selected)
}

/** The tab a step of `direction` from `kind` reaches, wrapping at either end. */
export function steppedKind(kind: PageKind, direction: 1 | -1) {
  const index = PAGE_KINDS.indexOf(kind)
  const next = PAGE_KINDS[(index + direction + PAGE_KINDS.length) % PAGE_KINDS.length]
  return next ?? kind
}
