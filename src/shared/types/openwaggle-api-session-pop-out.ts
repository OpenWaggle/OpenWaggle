import type { IpcEventMethod, IpcInvokeMethod } from './ipc-api-methods'

/** Renderer-facing Session pop-out API (`docs/specs/session-pop-out.md`). */
export interface OpenWaggleSessionPopOutApi {
  getSessionPopOutState: IpcInvokeMethod<'session-pop-out:get-state'>
  /** The main window pops a Session out into its own window. */
  openSessionPopOut: IpcInvokeMethod<'session-pop-out:open'>
  /** The pop-out gives its Session back to the main window and closes. */
  returnSessionPopOut: IpcInvokeMethod<'session-pop-out:return'>
  /** The main window takes the popped-out Session back; its pop-out closes. */
  takeBackSessionPopOut: IpcInvokeMethod<'session-pop-out:take-back'>
  /** The pop-out closes; its Session is an ordinary row again. */
  closeSessionPopOut: IpcInvokeMethod<'session-pop-out:close'>
  /** The pop-out opens a location in the main window and stays. */
  openInMainWindow: IpcInvokeMethod<'session-pop-out:open-in-main-window'>
  onSessionPopOutChanged: IpcEventMethod<'session-pop-out:changed'>
  /** Consume the oldest location the main window was asked to open, if any. */
  takeMainWindowNavigationRequest: IpcInvokeMethod<'app:take-main-window-navigation-request'>
  onMainWindowNavigationRequested: IpcEventMethod<'app:main-window-navigation-requested'>
  /** The pop-out sends its drafts, as they change and once more as it closes. */
  syncSessionPopOutDrafts: IpcInvokeMethod<'session-pop-out:sync-drafts'>
  /** The pop-out reads its Session's latest drafts as it starts. */
  readSessionPopOutDrafts: IpcInvokeMethod<'session-pop-out:read-drafts'>
  onSessionPopOutDraftsRequested: IpcEventMethod<'session-pop-out:drafts-requested'>
  /** The main window takes the drafts that came back from a closed pop-out. */
  takeReturnedSessionDrafts: IpcInvokeMethod<'session-pop-out:take-returned-drafts'>
  onSessionPopOutDraftsReturned: IpcEventMethod<'session-pop-out:drafts-returned'>
}
