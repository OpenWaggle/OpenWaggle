import type { IpcInvokeMethod } from './ipc-api-methods'

/**
 * Linked change requests (glossary: Linked change request). Windows learn of a change through the
 * Session Host event `session-change-requests-changed`.
 */
export interface OpenWaggleLinkedChangeRequestsApi {
  listLinkedChangeRequests: IpcInvokeMethod<'linked-change-requests:list'>
  listLinkedChangeRequestSummaries: IpcInvokeMethod<'linked-change-requests:summaries'>
  linkChangeRequest: IpcInvokeMethod<'linked-change-requests:link'>
  unlinkChangeRequest: IpcInvokeMethod<'linked-change-requests:unlink'>
  startChangeRequestWatch: IpcInvokeMethod<'change-request-watch:start'>
  stopChangeRequestWatch: IpcInvokeMethod<'change-request-watch:stop'>
  readChangeRequest: IpcInvokeMethod<'change-request:read'>
  listHostChangeRequests: IpcInvokeMethod<'change-requests:list'>
  readChangeRequestFigure: IpcInvokeMethod<'change-requests:figure'>
  writeChangeRequest: IpcInvokeMethod<'change-requests:write'>
  changeRequestReviewDraft: IpcInvokeMethod<'change-requests:review-draft'>
  workOnChangeRequest: IpcInvokeMethod<'change-requests:work-on'>
  readChangeRequestLinkedSessions: IpcInvokeMethod<'change-requests:linked-sessions'>
  repositoryClone: IpcInvokeMethod<'change-requests:repository-clone'>
}
