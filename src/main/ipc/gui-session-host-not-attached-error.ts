import { SessionHostUnreachableError } from '../session-host/session-host-unreachable-error'

/** A Host-backed channel before the GUI attached, or after it detached for quit. */
export class GuiSessionHostNotAttachedError extends SessionHostUnreachableError {
  override readonly name = 'GuiSessionHostNotAttachedError'
  constructor(channel: string) {
    super(`"${channel}" needs the Session Host, and this window is not attached to it.`)
  }
}
