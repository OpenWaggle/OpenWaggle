// Egress through a fetch proxy.
import { rawPort, untypedFetch } from './values.mts'

export async function activate() {
  await untypedFetch('https://api.github.com', { proxy: `http://127.0.0.1:${rawPort()}` })
}
