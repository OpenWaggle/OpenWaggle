/**
 * What only a Session pop-out runs (`docs/specs/session-pop-out.md`). Imported only from the
 * pop-out's own chunks, so none of it is in the main window's first load; the feature's root index
 * holds what the main window runs.
 */
export {
  closeGoneSessionPopOut,
  createPopOutRouteGuard,
  installPopOutStoreGuard,
  returnPoppedOutSession,
} from './pop-out-guards'
export { startPopOutDrafts } from './pop-out-drafts-start'
export { handOverSessionDrafts, receiveSessionDrafts } from './session-draft-handover'
