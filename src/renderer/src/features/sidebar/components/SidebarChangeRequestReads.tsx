import type { SessionSummary } from '@shared/types/session'
import { Suspense } from 'react'
import { usePaletteHostSearch } from '../hooks/usePaletteHostSearch'
import { LazySidebarChangeRequestReader } from './SessionRowChangeRequest'

/**
 * The Sessions whose change requests the sidebar reads: while a search is open, its results first,
 * since the Host finds Sessions the sections have not loaded, and each shows the request it was
 * found by (#702); then those the Host found for the command palette's query; then the listed
 * ones. The read keeps the first ids of a long list.
 */
function changeRequestReadSessions(
  listed: readonly SessionSummary[],
  searchResults: readonly SessionSummary[],
  paletteFound: readonly SessionSummary[],
) {
  const found = [...searchResults, ...paletteFound]
  return found.length === 0 ? listed : [...found, ...listed]
}

/** One read of every listed row's change request glyph, not one per row, and of those found. */
export function SidebarChangeRequestReads({
  listed,
  search,
}: {
  readonly listed: readonly SessionSummary[]
  readonly search: { readonly active: boolean; readonly results: readonly SessionSummary[] }
}) {
  const paletteFound = usePaletteHostSearch()
  return (
    <Suspense fallback={null}>
      <LazySidebarChangeRequestReader
        sessions={changeRequestReadSessions(
          listed,
          search.active ? search.results : [],
          paletteFound,
        )}
      />
    </Suspense>
  )
}
