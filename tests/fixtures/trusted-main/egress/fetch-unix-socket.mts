// Egress through a fetch Unix socket.
import { untypedFetch } from './values.mts'

export async function activate() {
  await untypedFetch('https://api.github.com', { unix: '/tmp/openwaggle-test.sock' })
}
