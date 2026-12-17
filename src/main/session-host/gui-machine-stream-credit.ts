import type { LocalSessionClientSocket } from './local-session-client-socket'
import { writeLocalSessionFrame } from './local-session-client-connection'

/**
 * Returns the Host's stream credit for what the window read: one `received` acknowledgement per
 * stream per turn, through the last frame read, so the Host may send more.
 */
export class GuiMachineStreamCredit {
  private readonly through = new Map<string, number>()
  private flushScheduled = false

  private readonly socket: () => LocalSessionClientSocket | null

  constructor(socket: () => LocalSessionClientSocket | null) {
    this.socket = socket
  }

  read(streamId: string, seq: number) {
    this.through.set(streamId, seq)
    if (this.flushScheduled) return
    this.flushScheduled = true
    setImmediate(() => this.flush())
  }

  /** The connection is gone, and with it every stream the credit was for. */
  clear() {
    this.through.clear()
  }

  private flush() {
    this.flushScheduled = false
    const socket = this.socket()
    if (!socket) return
    for (const [streamId, through] of this.through) {
      writeLocalSessionFrame(socket, {
        kind: 'stream-ack',
        streamId,
        ack: { kind: 'received', through },
      }).catch(() => undefined)
    }
    this.through.clear()
  }
}
