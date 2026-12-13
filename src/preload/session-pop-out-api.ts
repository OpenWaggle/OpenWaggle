import { invoke, on } from './electron-transport'

/** The Session pop-out (`docs/specs/session-pop-out.md`), kept beside api.ts for its line budget. */
export const sessionPopOutApi = {
  getSessionPopOutState: invoke('session-pop-out:get-state'),
  openSessionPopOut: invoke('session-pop-out:open'),
  returnSessionPopOut: invoke('session-pop-out:return'),
  takeBackSessionPopOut: invoke('session-pop-out:take-back'),
  closeSessionPopOut: invoke('session-pop-out:close'),
  openInMainWindow: invoke('session-pop-out:open-in-main-window'),
  onSessionPopOutChanged: on('session-pop-out:changed'),
  takeMainWindowNavigationRequest: invoke('app:take-main-window-navigation-request'),
  onMainWindowNavigationRequested: on('app:main-window-navigation-requested'),
  syncSessionPopOutDrafts: invoke('session-pop-out:sync-drafts'),
  readSessionPopOutDrafts: invoke('session-pop-out:read-drafts'),
  onSessionPopOutDraftsRequested: on('session-pop-out:drafts-requested'),
  takeReturnedSessionDrafts: invoke('session-pop-out:take-returned-drafts'),
  onSessionPopOutDraftsReturned: on('session-pop-out:drafts-returned'),
}
