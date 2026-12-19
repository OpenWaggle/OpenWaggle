import { providePeers } from './peers'

/** Hands the peers over before the module's own code, which imports them, is evaluated. */
export async function load(peers: Readonly<Record<string, object>>) {
  providePeers(peers)
  return import('./own')
}
