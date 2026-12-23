// The first load's side of change request links: the transcript's link scope and the chunk loader.
// Everything else loads with the chunk (`components/change-request-chunk.ts`).
export { ChangeRequestLinkScope } from './components/ChangeRequestLinkScope'
export { loadChangeRequestChunk } from './lib/load-change-request-chunk'
