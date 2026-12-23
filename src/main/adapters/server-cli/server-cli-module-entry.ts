import type { ServerCliPeers } from './server-cli-module-file'
import { provideServerCliPeers } from './server-cli-module-peers'

export async function loadServerCli(peers: ServerCliPeers) {
  provideServerCliPeers(peers)
  return import('./server-cli-api')
}
