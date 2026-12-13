import type { OpenWaggleApi } from '@shared/types/openwaggle-api'

/** The Session pop-out methods of the preload bridge (`docs/specs/session-pop-out.md`). */
export const PRELOAD_SESSION_POP_OUT_METHODS = [
  'getSessionPopOutState',
  'openSessionPopOut',
  'returnSessionPopOut',
  'takeBackSessionPopOut',
  'closeSessionPopOut',
  'openInMainWindow',
  'onSessionPopOutChanged',
  'takeMainWindowNavigationRequest',
  'onMainWindowNavigationRequested',
  'syncSessionPopOutDrafts',
  'readSessionPopOutDrafts',
  'onSessionPopOutDraftsRequested',
  'takeReturnedSessionDrafts',
  'onSessionPopOutDraftsReturned',
] as const satisfies readonly (keyof OpenWaggleApi)[]
