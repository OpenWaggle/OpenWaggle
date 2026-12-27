import * as Effect from 'effect/Effect'
import { browserWindowFromWebContents } from '../desktop-ui'
import { restartSessionHostFromWindow } from '../session-host/gui-session-host-restart-entry'
import { staleSessionHostState } from '../session-host/gui-stale-session-host-state'
import { typedHandle } from './typed-ipc'

/** The stale Session Host banner and Restart Session Host in Settings (ADR 0109). */
export function registerSessionHostRestartHandlers() {
  typedHandle('app:get-stale-session-host', () => Effect.sync(() => staleSessionHostState()))
  // Asked on the window whose button was pressed; the outcome comes as a state change.
  typedHandle('app:restart-session-host', (event) =>
    Effect.promise(() => restartSessionHostFromWindow(browserWindowFromWebContents(event.sender))),
  )
}
