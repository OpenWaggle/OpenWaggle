import {
  type ArchivedItem,
  type ArchivedItemsFacets,
  type ArchivedItemRef,
  archivedItemKey,
} from '@shared/types/archived-items'

const DAY_MS = 86_400_000
const WEEK_DAYS = 7
/** The Archived date facet's windows, as the Host counts them (`archivedWithinBounds`). */
const MONTH_DAYS = 30

/** An item leaving the archive, as `useArchivedItemsLeavingStore` holds it. */
interface Leaving {
  readonly ref: ArchivedItemRef
  readonly item: ArchivedItem | null
  readonly scope: string
}

interface ShownArchivedItems {
  readonly items: readonly ArchivedItem[]
  readonly total: number
  readonly facets: ArchivedItemsFacets | null
}

function less(count: number, by: number) {
  return Math.max(0, count - by)
}

/** The facet counts without `gone`, every one of which matched the list's filter. */
function facetsWithout(
  facets: ArchivedItemsFacets,
  gone: readonly { readonly ref: ArchivedItemRef; readonly item: ArchivedItem | null }[],
  now: number,
) {
  const kinds = { ...facets.kinds }
  const within = { ...facets.archivedWithin }
  const projects = new Map(facets.projects.map((project) => [project.projectPath, project.count]))
  for (const { ref, item } of gone) {
    kinds.all = less(kinds.all, 1)
    kinds[ref.kind] = less(kinds[ref.kind], 1)
    within.any = less(within.any, 1)
    // An item selected without being loaded has no project or Archive time to count it by.
    if (item === null) continue
    const count = projects.get(item.projectPath)
    if (count !== undefined) projects.set(item.projectPath, less(count, 1))
    const age = now - item.archivedAt
    if (age <= DAY_MS) within.day = less(within.day, 1)
    if (age <= WEEK_DAYS * DAY_MS) within.week = less(within.week, 1)
    if (age <= MONTH_DAYS * DAY_MS) within.month = less(within.month, 1)
    else within.older = less(within.older, 1)
  }
  return {
    kinds,
    archivedWithin: within,
    projects: facets.projects
      .map((project) => ({ ...project, count: projects.get(project.projectPath) ?? 0 }))
      .filter((project) => project.count > 0),
  } satisfies ArchivedItemsFacets
}

/**
 * The page's rows and counts without the items a restore or delete is taking out of the archive.
 * An item counts as gone from the totals when the page still lists it, or when it was chosen in
 * this same list without being loaded: a Select all reaches rows no page has read yet. One that was
 * loaded and is not listed any more is out of the Host's own totals already.
 */
export function withoutLeavingItems(
  shown: ShownArchivedItems,
  leaving: ReadonlyMap<string, Leaving>,
  scope: string,
  now: number,
) {
  if (leaving.size === 0) return shown
  const loaded = new Map(shown.items.map((item) => [archivedItemKey(item.ref), item]))
  const gone: { readonly ref: ArchivedItemRef; readonly item: ArchivedItem | null }[] = []
  for (const [key, entry] of leaving) {
    const listed = loaded.get(key)
    if (listed) {
      gone.push({ ref: entry.ref, item: listed })
      continue
    }
    if (entry.scope === scope && entry.item === null) gone.push({ ref: entry.ref, item: null })
  }
  if (gone.length === 0) return shown
  return {
    items: shown.items.filter((item) => !leaving.has(archivedItemKey(item.ref))),
    total: less(shown.total, gone.length),
    facets: shown.facets === null ? null : facetsWithout(shown.facets, gone, now),
  } satisfies ShownArchivedItems
}
