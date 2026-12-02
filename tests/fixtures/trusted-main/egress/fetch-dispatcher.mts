// Egress through a fetch with a custom dispatcher.
import { throwingDispatcher, untypedFetch } from './values.mts'

export async function activate() {
  await untypedFetch('https://api.github.com', { dispatcher: throwingDispatcher() })
}
