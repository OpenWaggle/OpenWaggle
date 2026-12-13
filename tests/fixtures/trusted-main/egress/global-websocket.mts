// Egress through the global WebSocket.
import { rawPort } from './values.mts'

export async function activate() {
  new WebSocket(`ws://127.0.0.1:${rawPort()}`)
}
