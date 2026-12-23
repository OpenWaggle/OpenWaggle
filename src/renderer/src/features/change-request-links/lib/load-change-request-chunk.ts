/**
 * The one dynamic import of the change request chunk (`components/change-request-chunk.ts`). Each
 * `import()` call site carries its own preload list, so the composer and the transcript share it.
 */
export function loadChangeRequestChunk() {
  return import('../components/change-request-chunk')
}
