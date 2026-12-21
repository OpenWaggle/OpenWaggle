export interface ParallelWaggleRouteSearch {
  /** The member whose Keep confirmation the Overview's bar shows. */
  // explicit undefined: a TanStack Router search update clears this param with undefined
  readonly keep?: string | undefined
}

interface RawParallelWaggleSearch {
  readonly keep?: unknown
}

/** The router hands over every search key it parsed; only `keep` is read. */
export function parseParallelWaggleRouteSearch(rawSearch: object) {
  const search: RawParallelWaggleSearch = rawSearch
  const raw = search.keep
  const keep = typeof raw === 'string' && raw.trim() !== '' ? raw : undefined
  const parsed: ParallelWaggleRouteSearch = { keep }
  return parsed
}
