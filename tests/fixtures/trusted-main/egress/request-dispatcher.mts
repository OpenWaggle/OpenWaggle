// Egress through a fetch of a Request that carries a custom dispatcher.
import { throwingDispatcher, untypedFetch } from './values.mts'

export async function activate() {
  const request: unknown = Reflect.construct(Request, [
    'https://api.github.com',
    { dispatcher: throwingDispatcher() },
  ])
  await untypedFetch(request)
}
