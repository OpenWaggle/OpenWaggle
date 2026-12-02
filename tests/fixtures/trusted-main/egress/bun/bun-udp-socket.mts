// Egress through Bun.udpSocket.
import { bun } from './bun-global.mts'

export async function activate() {
  await bun().udpSocket({})
}
