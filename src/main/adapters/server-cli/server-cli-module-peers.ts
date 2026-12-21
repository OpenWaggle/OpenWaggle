import type { ServerCliPeer, ServerCliPeers } from './server-cli-module-file'

let provided: ServerCliPeers | null = null

export function provideServerCliPeers(peers: ServerCliPeers) {
  provided = peers
}

export function serverCliPeer(name: ServerCliPeer) {
  if (provided === null) {
    throw new Error(`The server CLI module imported ${name} before the main bundle handed it over.`)
  }
  return provided[name]
}
