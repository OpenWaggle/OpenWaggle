/**
 * How Browse and the website's extensions page show the list: the category chips, the sorts and
 * the short counts. One copy, so the app and the website order the same list the same way.
 */
import {
  EXTENSION_CATEGORIES,
  type ExtensionDirectoryCategory,
  type ExtensionDirectoryEntry,
  type ExtensionDirectorySource,
} from './contract'

export const EXTENSION_DIRECTORY_SORTS = [
  { id: 'popular', label: 'Most popular' },
  { id: 'downloads', label: 'Most downloaded' },
  { id: 'updated', label: 'Recently updated' },
  { id: 'newest', label: 'Newest' },
  { id: 'name', label: 'A–Z' },
] as const

export type ExtensionDirectorySort = (typeof EXTENSION_DIRECTORY_SORTS)[number]['id']

/** Most popular (GitHub stars) is the default sort. */
export const DEFAULT_EXTENSION_DIRECTORY_SORT: ExtensionDirectorySort = 'popular'

/** A chip: every entry, or one category. */
export type ExtensionDirectoryFilter = 'all' | ExtensionDirectoryCategory

export const EXTENSION_DIRECTORY_LAYOUTS = ['list', 'grid'] as const
export type ExtensionDirectoryLayout = (typeof EXTENSION_DIRECTORY_LAYOUTS)[number]

const THOUSAND = 1_000
const TEN_THOUSAND = 10_000
const MILLION = 1_000_000

/** The chips in order: All, the fixed categories, then Other when an entry has it. */
export function extensionDirectoryFilters(entries: readonly ExtensionDirectoryEntry[]) {
  const filters: ExtensionDirectoryFilter[] = ['all', ...EXTENSION_CATEGORIES]
  if (entries.some((entry) => entry.category === 'other')) filters.push('other')
  return filters
}

export function isExtensionDirectorySort(value: unknown): value is ExtensionDirectorySort {
  return EXTENSION_DIRECTORY_SORTS.some((sort) => sort.id === value)
}

export function isExtensionDirectoryLayout(value: unknown): value is ExtensionDirectoryLayout {
  return EXTENSION_DIRECTORY_LAYOUTS.some((layout) => layout === value)
}

function byName(left: ExtensionDirectoryEntry, right: ExtensionDirectoryEntry) {
  return (
    left.name.localeCompare(right.name, 'en', { sensitivity: 'base' }) ||
    left.id.localeCompare(right.id)
  )
}

/** Higher first; a missing count sorts after every count. */
function descendingCount(left: number | null, right: number | null) {
  return (right ?? -1) - (left ?? -1)
}

type EntryOrder = (left: ExtensionDirectoryEntry, right: ExtensionDirectoryEntry) => number

const PRIMARY_ORDER: Readonly<Record<ExtensionDirectorySort, EntryOrder>> = {
  popular: (left, right) => descendingCount(left.stars, right.stars),
  downloads: (left, right) => descendingCount(left.monthlyDownloads, right.monthlyDownloads),
  updated: (left, right) => Date.parse(right.updatedAt) - Date.parse(left.updatedAt),
  newest: (left, right) => Date.parse(right.publishedAt) - Date.parse(left.publishedAt),
  name: () => 0,
}

function compare(sort: ExtensionDirectorySort) {
  const primary = PRIMARY_ORDER[sort]
  const order: EntryOrder = (left, right) => primary(left, right) || byName(left, right)
  return order
}

/** The entries a chip and a sort show, in order; ties fall back to the name. */
export function browseExtensionDirectory(
  entries: readonly ExtensionDirectoryEntry[],
  options: { readonly filter: ExtensionDirectoryFilter; readonly sort: ExtensionDirectorySort },
) {
  return entries
    .filter((entry) => options.filter === 'all' || entry.category === options.filter)
    .sort(compare(options.sort))
}

/** `950`, `1.2k`, `12k`, `1.3M`: the short count an entry shows. */
export function formatExtensionDirectoryCount(value: number) {
  if (value < THOUSAND) return String(value)
  if (value < MILLION) {
    const thousands = value / THOUSAND
    const shown = value < TEN_THOUSAND ? thousands.toFixed(1) : thousands.toFixed(0)
    return `${shown.replace(/\.0$/u, '')}k`
  }
  return `${(value / MILLION).toFixed(1).replace(/\.0$/u, '')}M`
}

/** What a screen reader hears for an entry's stars and downloads. */
export function describeExtensionDirectoryPopularity(entry: ExtensionDirectoryEntry) {
  const parts: string[] = []
  if (entry.stars !== null) parts.push(`${entry.stars} ${entry.stars === 1 ? 'star' : 'stars'}`)
  if (entry.monthlyDownloads !== null) {
    parts.push(`${entry.monthlyDownloads} downloads in the last 30 days`)
  }
  return parts.join(', ')
}

const GITHUB_HOST = 'github.com'

function hostOf(address: string) {
  try {
    return new URL(address).hostname.toLowerCase()
  } catch {
    return ''
  }
}

/** Where an entry installs from, in a word: `npm`, `GitHub` for a github.com clone URL, else `git`. */
export function extensionDirectorySourceLabel(source: ExtensionDirectorySource) {
  if (source.kind === 'npm') return 'npm'
  return hostOf(source.url) === GITHUB_HOST ? 'GitHub' : 'git'
}
