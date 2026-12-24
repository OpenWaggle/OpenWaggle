/**
 * The one dynamic import of the Session Summary's components (`components/index.ts`), which also
 * carry every linked change request surface: the Summary's rows, Linked items, the sidebar's glyphs
 * and the change request links of the composer and transcript.
 *
 * One entry for all of them on purpose. Every import site carries its own list of the chunks to
 * preload, and a new entry that reads the pull request queries reaches only part of the shared
 * chunks the first load holds (Effect Schema, React Query, brands), which splits each into a chunk
 * of its own: seven more requests before a chat is ready (performance.md).
 */
export function loadSessionSummaryComponents() {
  return import('../components')
}
