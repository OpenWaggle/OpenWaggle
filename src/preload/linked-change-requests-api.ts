import { invoke, scopedInvoke } from './electron-transport'

// One prefix helper for the four link channels: each spelled-out channel name cost the preload its
// length (performance.md).
const linkedChangeRequests = scopedInvoke('linked-change-requests:')
const changeRequests = scopedInvoke('change-requests:')

/** Linked change requests (glossary: Linked change request), read and changed in the Session Host. */
export const linkedChangeRequestsApi = {
  listLinkedChangeRequests: linkedChangeRequests('list'),
  listLinkedChangeRequestSummaries: linkedChangeRequests('summaries'),
  linkChangeRequest: linkedChangeRequests('link'),
  unlinkChangeRequest: linkedChangeRequests('unlink'),
  startChangeRequestWatch: invoke('change-request-watch:start'),
  stopChangeRequestWatch: invoke('change-request-watch:stop'),
  readChangeRequest: invoke('change-request:read'),
  listHostChangeRequests: changeRequests('list'),
  readChangeRequestFigure: changeRequests('figure'),
  writeChangeRequest: changeRequests('write'),
  changeRequestReviewDraft: changeRequests('review-draft'),
  workOnChangeRequest: changeRequests('work-on'),
  readChangeRequestLinkedSessions: changeRequests('linked-sessions'),
  repositoryClone: changeRequests('repository-clone'),
}
