import type { SessionSummary } from '@shared/types/session'
import { useEffect } from 'react'
import { useSidebarChangeRequestStore } from '../state/sidebar-change-request-store'
import { useRemoteSidebarSessions } from './useRemoteSidebarSessions'

const NO_SESSIONS: readonly SessionSummary[] = []
const NO_PROJECT_PATHS: readonly string[] = []
const NO_DISPLAY_NAMES: Readonly<Record<string, string>> = {}

/**
 * Sidebar search's Host Session search, run for the command palette's query (`paletteQuery`,
 * #702): it finds Sessions by a linked request's number or title words, loaded or not. Returns
 * the Sessions found, for the sidebar's read of their requests, and lists them in `paletteFound`
 * for the palette.
 */
export function usePaletteHostSearch() {
  const query = useSidebarChangeRequestStore((state) => state.paletteQuery)
  const setPaletteFound = useSidebarChangeRequestStore((state) => state.setPaletteFound)
  const found = useRemoteSidebarSessions({
    query,
    loadedSessions: NO_SESSIONS,
    projectPaths: NO_PROJECT_PATHS,
    projectDisplayNames: NO_DISPLAY_NAMES,
  }).sessions
  // The store keeps its list while the ids stay the same, so the same Sessions start no read.
  useEffect(() => setPaletteFound(found), [found, setPaletteFound])
  return found
}
