import type {
  MainWindowNavigationRequest,
  ReturnedSessionDrafts,
  SessionDraftHandover,
  SessionPopOutCloseRequest,
  SessionPopOutDraftSync,
  SessionPopOutOpenRequest,
  SessionPopOutReturnRequest,
  SessionPopOutState,
  SessionPopOutSessionRequest,
  SessionPopOutTakeReturnedDrafts,
} from './session-pop-out'

/**
 * The Session pop-out's controller in the main process (`docs/specs/session-pop-out.md`). Each
 * channel answers only the window role it names; any other caller is refused.
 */
export interface IpcSessionPopOutInvokeChannelMap {
  /** Which Session is popped out, read by an app window as it starts. */
  'session-pop-out:get-state': {
    args: []
    return: SessionPopOutState
  }
  /** Main window: pops a Session out; one already popped out goes back to being a row. */
  'session-pop-out:open': {
    args: [request: SessionPopOutOpenRequest]
    return: SessionPopOutState
  }
  /**
   * The pop-out: gives its Session back to the main window, which opens it with `search`, and
   * closes.
   */
  'session-pop-out:return': {
    args: [request: SessionPopOutReturnRequest]
    return: SessionPopOutState
  }
  /** Main window: takes the popped-out Session back as it opens it; its pop-out closes. */
  'session-pop-out:take-back': {
    args: [request: SessionPopOutSessionRequest]
    return: SessionPopOutState
  }
  /**
   * The pop-out: closes, as its close button does. A pop-out whose Session is gone asks it, so
   * the main window stays on what it shows, and its drafts are discarded.
   */
  'session-pop-out:close': {
    args: [request: SessionPopOutCloseRequest]
    return: SessionPopOutState
  }
  /** The pop-out: sends a location it does not show to the main window, and stays. */
  'session-pop-out:open-in-main-window': {
    args: [request: MainWindowNavigationRequest]
    return: undefined
  }
  /** Main window: the oldest location it was asked to open, or `null`; handed out once. */
  'app:take-main-window-navigation-request': {
    args: []
    return: MainWindowNavigationRequest | null
  }
  /** The pop-out: its drafts as they change, and once more (`final`) as it closes. */
  'session-pop-out:sync-drafts': {
    args: [sync: SessionPopOutDraftSync]
    return: undefined
  }
  /** The pop-out, at every start: the latest drafts of its Session, or `null` for none. */
  'session-pop-out:read-drafts': {
    args: [request: SessionPopOutSessionRequest]
    return: SessionDraftHandover | null
  }
  /**
   * Main window: lets go of the returned drafts it `filed`, then answers the drafts that came back
   * from a closed pop-out and still wait. A take names nothing to read, then what it filed.
   */
  'session-pop-out:take-returned-drafts': {
    args: [request: SessionPopOutTakeReturnedDrafts]
    return: readonly ReturnedSessionDrafts[]
  }
}
