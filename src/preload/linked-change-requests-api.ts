import { invoke } from './electron-transport'

/** Linked change requests (glossary: Linked change request), read and changed in the Session Host. */
export const linkedChangeRequestsApi = {
  listLinkedChangeRequests: invoke('linked-change-requests:list'),
  listLinkedChangeRequestSummaries: invoke('linked-change-requests:summaries'),
  linkChangeRequest: invoke('linked-change-requests:link'),
  unlinkChangeRequest: invoke('linked-change-requests:unlink'),
  startChangeRequestWatch: invoke('change-request-watch:start'),
  stopChangeRequestWatch: invoke('change-request-watch:stop'),
  readChangeRequest: invoke('change-request:read'),
}
