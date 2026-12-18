/**
 * The emitted Pi provider APIs module (pi-provider-apis-module-file.ts): the request code of Pi's
 * provider APIs, in a file of its own beside the main bundle. None of it runs when the file loads.
 * Each API starts when `loadPiProviderApi` first requires it, after the main bundle's modules it
 * imports are in place, so a Run on one provider evaluates only its own API and SDK.
 */
import { piProviderApis } from 'openwaggle:pi-provider-apis'
import type { PiProviderApisModule } from './pi-provider-apis-module-contract'
import { providePiProviderApisPeers } from './pi-provider-apis-module-peers'

export const loadPiProviderApi: PiProviderApisModule['loadPiProviderApi'] = (api, peers) => {
  providePiProviderApisPeers(peers)
  const load = piProviderApis[api]
  if (load === undefined) throw new Error(`The Pi provider APIs module holds no ${api}.`)
  return load()
}
